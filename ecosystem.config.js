module.exports = {
  apps: [
    {
      name: 'events',
      script: './lib/server',
      args: '',
      interpreter: 'node',
      node_args: '--max-old-space-size=3072 --expose-gc',
      max_memory_restart: '2560M',
      env: {
        NODE_ENV: 'production'
      },
      exec_mode: 'cluster_mode',
      wait_ready: true,
      // 等 ready 最多 120 秒（啟動要做 sequelize.sync，正式機實測約 57 秒才聽 port）；逾時 pm2 照樣換，不會卡死
      listen_timeout: 120000,
      instances: 'max',
      pmx: false
    }
  ]
};
