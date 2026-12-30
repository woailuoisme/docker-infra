// 错误码统一定义
export const ERROR_CODES = {
  E101: '货道库存为空',
  E102: '红外传感器未感应',
  E103: '电机电流过载',
  E201: '微波炉功率异常',
  E202: '微波炉超时',
  E301: '冷冻温区超温',
  E401: 'GPS信号丢失',
  E501: '摄像头离线'
};

// 城市地理坐标基准点 (纬度 lat, 经度 lng)
export const LOCATIONS = {
  SH: { lat: 31.2304, lng: 121.4737 }, // 上海
  SZ: { lat: 22.5431, lng: 114.0579 }, // 深圳
  HN: { lat: 20.0440, lng: 110.3499 }  // 海南海口
};

// 默认 10 台设备模拟集群
export const DEFAULT_DEVICES = [
  'VM-SH-001', 'VM-SH-002', 'VM-SH-003', 'VM-SH-004',
  'VM-SZ-001', 'VM-SZ-002', 'VM-SZ-003',
  'VM-HN-001', 'VM-HN-002', 'VM-HN-003'
].join(',');

/**
 * 读取整数环境变量
 * @param {string} key 环境变量名
 * @param {number} fallback 缺省值
 */
const intEnv = (key, fallback) => parseInt(Bun.env[key], 10) || fallback;

/**
 * 读取浮点环境变量
 * @param {string} key 环境变量名
 * @param {number} fallback 缺省值
 */
const floatEnv = (key, fallback) => parseFloat(Bun.env[key]) || fallback;

// 运行时环境配置
export const config = {
  mqtt: {
    host: Bun.env.MQTT_HOST || 'localhost',
    port: intEnv('MQTT_PORT', 1883),
    username: Bun.env.MQTT_USERNAME || '',
    password: Bun.env.MQTT_PASSWORD || '',
    maxReconnects: intEnv('MQTT_MAX_RECONNECTS', 10)
  },
  simulation: {
    devices: (Bun.env.DEVICE_NO || DEFAULT_DEVICES)
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
    reportInterval: intEnv('REPORT_INTERVAL', 10000),
    chanceTempOverheat: floatEnv('EVENT_CHANCE_TEMP_OVERHEAT', 0),
    chanceVandalism: floatEnv('EVENT_CHANCE_VANDALISM', 0),
    chanceDoor: floatEnv('EVENT_CHANCE_DOOR', 0)
  },
  device: {
    firmware: '5.0.1',
    hardware: 'v3.2',
    channelMealCount: 48,
    channelMealCapacity: 4,
    channelSauceCount: 5,
    channelSauceCapacity: 10
  }
};
