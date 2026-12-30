const result = await Bun.build({
  entrypoints: ['./src/index.js'],
  target: 'bun',
  minify: true,
  compile: {
    outfile: './dist/app',
    // trim 显著缩减二进制体积；保留运行时 .env 自动加载
    trim: true,
    autoloadDotenv: true,
    autoloadBunfig: false,
  },
});

if (!result.success) {
  for (const log of result.logs) console.error(log.message);
  process.exit(1);
}

console.log('Built ./dist/app');
