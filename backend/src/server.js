const app = require('./app');
const config = require('./config');

app.listen(config.port, () => {
  console.log(`Máy chủ đang chạy tại http://localhost:${config.port}`);
});
