import mqtt from 'mqtt';
import { config } from './config.js';
import { log } from './logger.js';

/**
 * 售货机 MQTT 5.0 通讯层适配器
 * 职责：连接生命周期维护、遗嘱消息 (LWT)、Topic 订阅与标准化消息发布。
 */
export class VendingMqttClient {
  /**
   * @param {import('./machine.js').FrozenMealVendingMachine} machine 设备领域状态机
   */
  constructor(machine) {
    this.machine = machine;
    this.deviceNo = machine.deviceNo;
    this.baseTopic = `v1/vm/${this.deviceNo}`;
    this.reconnectCount = 0;
    this.maxReconnects = config.mqtt.maxReconnects;

    this.client = null;
    // 离线缓存 (FIFO，最多 500 条)，重连后补发
    this.backfill = [];
    this.bindMachineEvents();
    this.connect();
  }

  /**
   * 监听 Machine 触发的领域事件，并转化为 MQTT 消息对外发布
   */
  bindMachineEvents() {
    this.machine.on('ack', payload => this.sendAck(payload.cmdId, payload.status, payload.result, payload.error));
    this.machine.on('event', ({ eventType, data }) => this.sendEvent(eventType, data));
  }

  /**
   * 建立 MQTT 5.0 连接
   */
  connect() {
    const { host, port, username, password } = config.mqtt;

    const options = {
      clientId: `VM_${this.deviceNo}_${Math.random().toString(16).slice(2, 6)}`,
      protocolVersion: 5,
      clean: true,
      will: {
        topic: `${this.baseTopic}/status`,
        payload: JSON.stringify({
          status: 'offline',
          device_no: this.deviceNo,
          reason: 'unexpected',
          ts: Math.floor(Date.now() / 1000)
        }),
        qos: 1,
        retain: true
      }
    };

    if (username) {
      options.username = username;
      options.password = password;
    }

    log('init', '[INIT]', `[${this.deviceNo}] Attempting to connect to mqtt://${host}:${port}...`);
    this.client = mqtt.connect(`mqtt://${host}:${port}`, options);

    this.setupClientHandlers();
  }

  /**
   * 注册 MQTT 客户端网络事件回调
   */
  setupClientHandlers() {
    const { host, port } = config.mqtt;

    this.client.on('connect', connack => {
      this.reconnectCount = 0;
      const { lat, lng } = this.machine.location;
      log(
        'info',
        '[CONNECT]',
        `${this.deviceNo} connected (Session: ${connack.sessionPresent}) [Loc: ${lat.toFixed(2)},${lng.toFixed(2)}]`
      );

      // 订阅远程控制指令 (QoS 2)
      this.client.subscribe(`${this.baseTopic}/commands`, { qos: 2 }, err => {
        if (err) {
          log('error', '[SUBSCRIBE]', `Failed to subscribe ${this.baseTopic}/commands: ${err.message}`);
        } else {
          log('info', '[SUBSCRIBE]', `Subscribed to ${this.baseTopic}/commands`);
        }
      });

      // 发布上线在线状态并补发离线缓存
      this.publishStatus('online');
      this.flushBackfill();
    });

    this.client.on('reconnect', () => {
      this.reconnectCount++;
      if (this.reconnectCount > this.maxReconnects) {
        log('error', '[FATAL]', `[${this.deviceNo}] Max reconnect attempts (${this.maxReconnects}) reached. Stopping.`);
        this.client.end(true);
        process.exit(1);
      }
      log(
        'warn',
        '[RECONNECT]',
        `[${this.deviceNo}] Reconnecting (Attempt ${this.reconnectCount}/${this.maxReconnects})...`
      );
    });

    this.client.on('offline', () => {
      log('warn', '[OFFLINE]', `[${this.deviceNo}] Client went offline`);
    });

    this.client.on('error', err => {
      log('error', '[ERROR]', `[${this.deviceNo}] MQTT Error: ${err.message}`);
      if (err.code === 'ENOTFOUND') {
        log('error', '[FATAL]', `Host ${host} not found. Check MQTT_HOST config.`);
      } else if (err.code === 'ECONNREFUSED') {
        log('error', '[FATAL]', `Connection refused at ${host}:${port}. Is Mosquitto running?`);
      }
    });

    this.client.on('message', (_topic, message) => this.handleIncomingMessage(message));
  }

  /**
   * 处理云端下发消息并转发给 Machine
   * @param {Buffer} message
   */
  handleIncomingMessage(message) {
    try {
      const { cmd_id, action, params = {} } = JSON.parse(message.toString());
      log('cmd', '[CMD]', `[${this.deviceNo}] Received: ${action} (cmd_id: ${cmd_id})`);

      this.machine.executeCommand({ cmd_id, action, params });
    } catch (e) {
      log('error', '[ERROR]', `[${this.deviceNo}] Failed to parse incoming command: ${e.message}`);
    }
  }

  /**
   * 发布消息到设备子 Topic，未连接时跳过
   * @param {string} suffix Topic 后缀
   * @param {object} payload
   * @param {object} options
   * @returns {boolean} 是否已发送
   */
  publish(suffix, payload, options) {
    if (!this.client?.connected) return false;
    this.client.publish(`${this.baseTopic}/${suffix}`, JSON.stringify(payload), options);
    return true;
  }

  /**
   * 离线缓存消息 (FIFO，最多 500 条)
   * @param {object} payload 消息体
   * @param {object} options 发布选项
   */
  queueBackfill(payload, options) {
    if (this.backfill.length >= 500) this.backfill.shift();
    this.backfill.push({ payload, options });
  }

  /**
   * 重连后按 FIFO 补发离线消息，并标记 backfill=true
   */
  flushBackfill() {
    while (this.backfill.length) {
      const { payload, options } = this.backfill.shift();
      const properties = {
        ...options.properties,
        userProperties: { ...options.properties?.userProperties, backfill: 'true' }
      };
      this.client.publish(`${this.baseTopic}/events`, JSON.stringify(payload), { ...options, properties });
    }
  }

  // ==================== 消息发布方法 ====================

  /**
   * 发布遥测数据 (QoS 0)，离线时缓存等待补发
   * @param {object} payload
   * @returns {boolean} 是否实时发送
   */
  publishTelemetry(payload) {
    const options = {
      qos: 0,
      properties: {
        contentType: 'application/json',
        userProperties: { priority: 'low' }
      }
    };

    if (this.publish('telemetry', payload, options)) return true;
    this.queueBackfill(payload, options);
    return false;
  }

  /**
   * 发布设备业务事件 (QoS 1)，离线时缓存等待补发
   * @param {string} eventType
   * @param {object} data
   * @returns {boolean} 是否实时发送
   */
  sendEvent(eventType, data) {
    const payload = {
      event_type: eventType,
      data,
      ts: Math.floor(Date.now() / 1000)
    };

    const isHighPriority = eventType.includes('FAIL') || eventType.includes('JAM');
    const options = {
      qos: 1,
      properties: {
        contentType: 'application/json',
        userProperties: { priority: isHighPriority ? 'high' : 'normal' }
      }
    };

    if (!this.publish('events', payload, options)) {
      this.queueBackfill(payload, options);
      return false;
    }

    log('event', '[EVENT]', `[${this.deviceNo}] ${eventType}`);
    return true;
  }

  /**
   * 发布指令确认应答 ACK (QoS 1)
   * @param {string} cmdId
   * @param {'success'|'failed'|'rejected'} status
   * @param {object|null} result
   * @param {object|null} error
   */
  sendAck(cmdId, status, result = null, error = null) {
    const payload = { cmd_id: cmdId, status, result, error };
    if (this.publish('commands/ack', payload, { qos: 1 })) {
      log('cmd', '[ACK]', `[${this.deviceNo}] ${cmdId} -> ${status}`);
    }
  }

  /**
   * 发布设备在线/离线状态 (QoS 1, retain: true)
   * @param {'online'|'offline'} status
   */
  publishStatus(status) {
    this.publish(
      'status',
      {
        status,
        device_no: this.deviceNo,
        firmware: config.device.firmware,
        hardware: config.device.hardware,
        ts: Math.floor(Date.now() / 1000)
      },
      { qos: 1, retain: true }
    );
  }

  /**
   * 优雅关闭连接
   */
  close() {
    if (!this.client) return;
    this.publishStatus('offline');
    this.client.end();
  }
}
