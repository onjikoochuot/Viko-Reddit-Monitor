// Uses the Microsoft Edge already installed on Windows (no browser download needed).
module.exports = {
  testDir: '.',
  timeout: 60000,
  workers: 2,
  use: { channel: process.env.PW_CHANNEL || 'msedge', headless: true, serviceWorkers: process.env.PW_SW || 'allow' },
}
