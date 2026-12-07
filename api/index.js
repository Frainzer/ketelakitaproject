const { createApp } = require('../server');

let cachedApp = null;

module.exports = (req, res) => {
  if (!cachedApp) {
    cachedApp = createApp().app;
  }
  return cachedApp(req, res);
};
