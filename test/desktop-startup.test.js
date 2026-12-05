const { fork } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

test("desktop server reports its assigned port after it is listening", async () => {
  const child = fork(path.join(__dirname, "..", "server.js"), [], {
    env: { ...process.env, PORT: "0", HABIT_DATA_FILE: path.join(require("node:os").tmpdir(), `habit-quest-${process.pid}.json`) },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });

  try {
    const message = await Promise.race([
      once(child, "message").then(([value]) => value),
      once(child, "exit").then(([code]) => { throw new Error(`Server exited before readiness (code ${code})`); }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Server startup timed out")), 5000)),
    ]);

    assert.equal(message.type, "listening");
    assert.ok(Number.isInteger(message.port));
    assert.ok(message.port > 0);

    const response = await fetch(`http://127.0.0.1:${message.port}/`);
    assert.equal(response.status, 200);
  } finally {
    child.kill();
  }
});
