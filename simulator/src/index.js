import { config } from './config.js';
import { color, log } from './logger.js';
import { FrozenMealVendingMachine } from './machine.js';
import { VendingMqttClient } from './mqtt.js';

/**
 * 生成并上报一次遥测数据
 * @param {FrozenMealVendingMachine} machine
 * @param {VendingMqttClient} mqttClient
 */
function sendTelemetry(machine, mqttClient) {
  const payload = machine.generateTelemetry();
  if (!mqttClient.publishTelemetry(payload)) return;

  const { avgTemp, rssi, doorClosed } = machine.summarizeTelemetry(payload);
  const doorStatus = doorClosed ? 'Closed' : color('red', 'OPEN');

  log(
    'info',
    '[TELEMETRY]',
    `[${machine.deviceNo}] Sent. AvgTemp: ${avgTemp}°C | RSSI: ${rssi}dBm | Door: ${doorStatus}`
  );
}

/**
 * 售货机模拟器集群调度入口
 * 职责：解析设备列表、启动多机实例、打散网络上报 Jitter、统一处理系统优雅停机。
 */
function main() {
  const { devices, reportInterval } = config.simulation;
  log('init', '[BOOT]', `Starting Vending Machine Simulator Cluster (${devices.length} devices)...`);

  const instances = [];
  const timers = [];

  devices.forEach((deviceNo, index) => {
    const machine = new FrozenMealVendingMachine(deviceNo);
    const mqttClient = new VendingMqttClient(machine);
    instances.push({ machine, mqttClient });

    // 随机抖动 + 错峰启动，避免多设备同时上报挤占 Broker
    const jitter = Math.floor(Math.random() * 2000);
    const startupTimer = setTimeout(() => {
      timers.push(setInterval(() => sendTelemetry(machine, mqttClient), reportInterval));
    }, index * 500 + jitter);

    timers.push(startupTimer);
  });

  // 优雅停机信号捕获
  const shutdown = signal => {
    log('warn', '[EXIT]', `Received ${signal}. Shutting down all simulators gracefully...`);
    timers.forEach(t => clearTimeout(t));
    instances.forEach(({ mqttClient }) => mqttClient.close());
    setTimeout(() => process.exit(0), 500);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
