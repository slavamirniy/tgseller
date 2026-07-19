module.exports = {
  apps: [{
    name: 'tgseller',
    script: 'dist/index.js',
    cwd: '/root/tgseller',
    interpreter: '/root/.nvm/versions/node/v20.20.2/bin/node',
    autorestart: true,
    watch: false,
    max_memory_restart: '256M',
    env: {
      NODE_ENV: 'production',
    },
  }],
};
