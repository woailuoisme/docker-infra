import { EventEmitter } from 'node:events';
import { ERROR_CODES, LOCATIONS, config } from './config.js';

/**
 * 按小数位解析浮点值
 * @param {number} value 原始数值
 * @param {number} digits 小数位数
 */
const round = (value, digits) => parseFloat(value.toFixed(digits));

/** 设备编号中的城市编码匹配规则 */
const CITY_PATTERN = /-([A-Z]{2})-/;

/** 指令动作到处理方法的映射 */
const COMMAND_METHODS = {
  DISPENSE: 'handleDispense',
  START_VIDEO: 'handleStartVideo',
  STOP_VIDEO: 'handleStopVideo',
  REBOOT: 'handleReboot',
  LOCK_CHANNEL: 'handleLockChannel',
  UNLOCK_CHANNEL: 'handleUnlockChannel',
  SET_CONFIG: 'handleSetConfig'
};

/**
 * 按通道前缀生成货道库存表
 * @param {string} prefix 通道前缀 (M/S)
 * @param {number} count 货道数量
 * @param {number} capacity 每道容量
 */
function createChannels(prefix, count, capacity) {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`${prefix}-${String(i + 1).padStart(2, '0')}`, capacity])
  );
}

/**
 * 冷链便当自动售货机核心领域模型 (IoT Edge State Machine)
 * 职责：维护机身硬件状态、货道库存、温控与传感器读数，处理设备控制指令并触发领域事件。
 */
export class FrozenMealVendingMachine extends EventEmitter {
  constructor(deviceNo) {
    super();
    this.deviceNo = deviceNo;

    // 货道库存 (48 个便当货道，5 个酱包货道)
    this.mealChannels = createChannels('M', config.device.channelMealCount, config.device.channelMealCapacity);
    this.sauceChannels = createChannels('S', config.device.channelSauceCount, config.device.channelSauceCapacity);
    this.lockedChannels = new Set();

    // 微波加热单元
    this.ovens = {
      OVEN_A: { status: 'idle', power: 0 },
      OVEN_B: { status: 'idle', power: 0 }
    };

    // 传感器状态基准值
    this.freezerTemps = [-18.5, -19.0, -18.2, -18.8];
    this.ambientTemp = 25.0;
    this.voltage = 220.5;
    this.current = 1.2;
    this.uptime = 0;
    this.doorClosed = true;
    this.vibrationG = 0.02;
    this.rssi = -65;

    // 地理位置初始化 (基于设备编号规则分配，附加随机偏移模拟真实网格点位)
    this.location = this.initLocation(deviceNo);

    // 指令幂等缓存 (环形滑动窗口，最多保存 100 条)
    this.cmdCache = [];

    // 视频推流自动关闭定时器 (camera_id -> Timeout)
    this.streams = new Map();
  }

  /**
   * 根据设备编号前缀计算地理坐标基准点及随机偏移
   * @param {string} deviceNo
   * @returns {{ lat: number, lng: number }}
   */
  initLocation(deviceNo) {
    const cityCode = CITY_PATTERN.exec(deviceNo)?.[1];
    const baseLoc = LOCATIONS[cityCode] ?? LOCATIONS.SH;

    return {
      lat: baseLoc.lat + (Math.random() - 0.5) * 0.02,
      lng: baseLoc.lng + (Math.random() - 0.5) * 0.02
    };
  }

  /**
   * 执行下发控制指令
   * @param {{ cmd_id: string, action: string, params: object }} commandPayload
   */
  executeCommand({ cmd_id, action, params = {} }) {
    // 幂等性校验
    if (this.cmdCache.includes(cmd_id)) {
      this.emit('ack', {
        cmdId: cmd_id,
        status: 'success',
        result: { note: 'duplicate, already executed' }
      });
      return;
    }

    this.cmdCache.push(cmd_id);
    if (this.cmdCache.length > 100) this.cmdCache.shift();

    const method = Object.hasOwn(COMMAND_METHODS, action) ? COMMAND_METHODS[action] : null;
    if (method) {
      this[method](cmd_id, params);
      return;
    }

    this.emit('ack', {
      cmdId: cmd_id,
      status: 'rejected',
      result: null,
      error: { code: 'E000', message: `Unknown action: ${action}` }
    });
  }

  // ==================== 业务动作实现 ====================

  handleDispense(cmdId, params) {
    const startTime = Date.now();
    const {
      order_id = 'ORD_UNKNOWN',
      meal_cid = 'M-01',
      sauce_cid = 'S-01',
      oven_id = 'OVEN_A',
      heat_seconds = 90
    } = params;

    // 检查货道是否锁定
    if (this.lockedChannels.has(meal_cid)) {
      this.emit('ack', {
        cmdId,
        status: 'failed',
        result: null,
        error: { code: 'E103', message: `Channel ${meal_cid} is locked` }
      });
      return;
    }

    // 检查货道库存
    if ((this.mealChannels[meal_cid] || 0) <= 0) {
      this.emit('event', {
        eventType: 'DISPENSE_FAILED',
        data: { order_id, meal_cid, error_code: 'E101' }
      });
      this.emit('ack', {
        cmdId,
        status: 'failed',
        result: null,
        error: { code: 'E101', message: ERROR_CODES.E101 }
      });
      return;
    }

    // 模拟出货机械卡货故障 (3% 概率)
    if (Math.random() < 0.03) {
      this.lockedChannels.add(meal_cid);
      this.emit('event', {
        eventType: 'CHANNEL_JAM',
        data: {
          channel_id: meal_cid,
          motor_current: round(Math.random() + 4, 2),
          error_code: 'E103',
          image_url: `https://oss.example.com/${this.deviceNo}/jam_${Date.now()}.jpg`
        }
      });
      this.emit('ack', {
        cmdId,
        status: 'failed',
        result: null,
        error: { code: 'E103', message: ERROR_CODES.E103 }
      });
      return;
    }

    // 模拟加热模块功率异常 (2% 概率)
    if (Math.random() < 0.02) {
      this.emit('event', {
        eventType: 'HEATING_FAILURE',
        data: {
          oven_id,
          expected_power: 1100,
          actual_power: Math.floor(Math.random() * 50) + 10,
          exhaust_temp: round(22 + Math.random() * 3, 1)
        }
      });
      this.emit('ack', {
        cmdId,
        status: 'failed',
        result: null,
        error: { code: 'E201', message: ERROR_CODES.E201 }
      });
      return;
    }

    // 扣减商品与酱料库存
    this.mealChannels[meal_cid]--;
    this.sauceChannels[sauce_cid] = Math.max(0, (this.sauceChannels[sauce_cid] || 0) - 1);

    // 出货成功事件
    this.emit('event', {
      eventType: 'DISPENSE_SUCCESS',
      data: {
        order_id,
        meal_cid,
        sauce_cid,
        oven_id,
        heat_duration: heat_seconds,
        image_url: `https://oss.example.com/${this.deviceNo}/dispense_${Date.now()}.jpg`
      }
    });

    const durationMs = Date.now() - startTime + heat_seconds * 1000;
    this.emit('ack', {
      cmdId,
      status: 'success',
      result: {
        executed_at: Math.floor(Date.now() / 1000),
        duration_ms: durationMs
      }
    });
  }

  /**
   * 开启视频推流并按 duration 自动关闭 (最大 300 秒)
   * @param {string} cmdId 指令 ID
   * @param {{ camera_id?: string, duration?: number }} params 指令参数
   */
  handleStartVideo(cmdId, { camera_id = 'CAM_TOP', duration = 120 } = {}) {
    const seconds = Math.min(Math.max(Number(duration) || 0, 1), 300);
    clearTimeout(this.streams.get(camera_id));
    const timer = setTimeout(() => this.streams.delete(camera_id), seconds * 1000);
    timer.unref?.();
    this.streams.set(camera_id, timer);

    this.emit('ack', {
      cmdId,
      status: 'success',
      result: { camera_id, streaming: true }
    });
  }

  /**
   * 停止视频推流并清理自动关闭定时器
   * @param {string} cmdId 指令 ID
   * @param {{ camera_id?: string }} params 指令参数
   */
  handleStopVideo(cmdId, { camera_id = 'CAM_TOP' } = {}) {
    clearTimeout(this.streams.get(camera_id));
    this.streams.delete(camera_id);

    this.emit('ack', {
      cmdId,
      status: 'success',
      result: { camera_id, streaming: false }
    });
  }

  handleReboot(cmdId, { delay = 0 } = {}) {
    this.emit('ack', {
      cmdId,
      status: 'success',
      result: { scheduled_at: Math.floor(Date.now() / 1000) + delay }
    });
  }

  handleLockChannel(cmdId, { channel_id } = {}) {
    if (channel_id) this.lockedChannels.add(channel_id);
    this.emit('ack', {
      cmdId,
      status: 'success',
      result: { channel_id, locked: true }
    });
  }

  handleUnlockChannel(cmdId, { channel_id } = {}) {
    if (channel_id) this.lockedChannels.delete(channel_id);
    this.emit('ack', {
      cmdId,
      status: 'success',
      result: { channel_id, locked: false }
    });
  }

  handleSetConfig(cmdId, params = {}) {
    this.emit('ack', {
      cmdId,
      status: 'success',
      result: { updated: Object.keys(params) }
    });
  }

  // ==================== 遥测与环境感知 ====================

  /**
   * 提取遥测摘要供日志输出
   * @param {object} payload 遥测 Payload
   * @returns {{ avgTemp: string, rssi: number, doorClosed: boolean }}
   */
  summarizeTelemetry(payload) {
    const temps = payload.environment.freezer_temps;
    return {
      avgTemp: (temps.reduce((sum, t) => sum + t, 0) / temps.length).toFixed(1),
      rssi: payload.connectivity.rssi,
      doorClosed: payload.system.door_closed
    };
  }

  /**
   * 刷新传感器状态并生成标准化遥测数据 Payload
   * @returns {object} MQTT 5.0 协议规范遥测 Payload
   */
  generateTelemetry() {
    this.uptime += 10;
    this.rssi = Math.max(-110, Math.min(-40, this.rssi + Math.floor(Math.random() * 5 - 2)));

    // 模拟冷柜温区波动与环境气温
    this.freezerTemps = this.freezerTemps.map(t => round(t + (Math.random() - 0.5) * 0.2, 2));
    this.ambientTemp = round(25 + Math.random() * 2, 1);
    this.vibrationG = round(Math.random() * 0.05, 3);

    // 随机模拟温区超温报警
    if (config.simulation.chanceTempOverheat > 0 && Math.random() < config.simulation.chanceTempOverheat) {
      const zoneIndex = Math.floor(Math.random() * 4);
      this.freezerTemps[zoneIndex] = -8.0;
      this.emit('event', {
        eventType: 'TEMP_OVERHEAT',
        data: {
          zone_index: zoneIndex,
          temperature: -8.0,
          threshold: -10.0,
          error_code: 'E301'
        }
      });
    }

    // 随机模拟暴力撞击与破坏
    if (config.simulation.chanceVandalism > 0 && Math.random() < config.simulation.chanceVandalism) {
      const gForce = round(Math.random() * 2.5 + 2.5, 2);
      this.emit('event', {
        eventType: 'VANDALISM_ALERT',
        data: {
          g_force: gForce,
          image_url: `https://oss.example.com/${this.deviceNo}/alert_${Date.now()}.jpg`,
          video_url: `https://oss.example.com/${this.deviceNo}/alert_${Date.now()}.mp4`
        }
      });
    }

    // 随机模拟门异常开启
    if (config.simulation.chanceDoor > 0 && Math.random() < config.simulation.chanceDoor) {
      this.doorClosed = false;
      this.emit('event', {
        eventType: 'DOOR_OPENED',
        data: { door_id: 'MAIN', timestamp: Math.floor(Date.now() / 1000) }
      });
    } else {
      this.doorClosed = true;
    }

    return {
      device_no: this.deviceNo,
      ts: new Date().toISOString(),
      system: {
        voltage: round(this.voltage + (Math.random() - 0.5), 1),
        current: round(this.current + (Math.random() - 0.5) * 0.2, 2),
        uptime: this.uptime,
        door_closed: this.doorClosed
      },
      environment: {
        freezer_temps: this.freezerTemps,
        ambient_temp: this.ambientTemp,
        vibration_g: this.vibrationG
      },
      connectivity: {
        rssi: this.rssi,
        type: '4G',
        csq: Math.floor((this.rssi + 113) / 2)
      },
      location: {
        lat: round(this.location.lat + (Math.random() - 0.5) * 0.0001, 6),
        lng: round(this.location.lng + (Math.random() - 0.5) * 0.0001, 6)
      }
    };
  }
}
