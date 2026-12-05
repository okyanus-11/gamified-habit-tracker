const { fork } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

test("desktop server reports its assigned port after it is listening", async () => {
  const child = fork(path.join(__dirname, "..", "server.js"), [], {
    env: {
      ...process.env,
      PORT: "0",
      HABIT_DATA_FILE: path.join(os.tmpdir(), `habit-quest-${process.pid}.json`),
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });

  try {
    const message = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(new Error("Server startup timed out")), 5000);
      const finish = (error, value) => {
        clearTimeout(timeout);
        child.removeListener("message", onMessage);
        child.removeListener("exit", onExit);
        if (error) reject(error);
        else resolve(value);
      };
      const onMessage = (value) => finish(null, value);
      const onExit = (code) => finish(new Error(`Server exited before readiness (code ${code})`));
      child.once("message", onMessage);
      child.once("exit", onExit);
    });

    assert.equal(message.type, "listening");
    assert.equal(message.host, "127.0.0.1");
    assert.ok(Number.isInteger(message.port));
    assert.ok(message.port > 0);

    const response = await fetch(`http://127.0.0.1:${message.port}/`);
    assert.equal(response.status, 200);
  } finally {
    child.kill();
  }
});
