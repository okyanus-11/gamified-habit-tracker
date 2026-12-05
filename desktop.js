const { app, BrowserWindow, dialog } = require("electron");
const { fork } = require("child_process");

let server;
let window;

function startServer() {
  return new Promise((resolve, reject) => {
    server = fork(require.resolve("./server.js"), [], {
      env: { ...process.env, PORT: "0" },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });

    const timeout = setTimeout(() => {
      reject(new Error("The local server did not become ready in time."));
      server.kill();
    }, 15000);

    server.once("message", (message) => {
      if (!message || message.type !== "listening" || message.host !== "127.0.0.1" || !Number.isInteger(message.port)) return;
      clearTimeout(timeout);
      resolve(message.port);
    });

    server.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });

    server.once("exit", (code) => {
      clearTimeout(timeout);
      if (!window) reject(new Error(`The local server exited before startup (code ${code}).`));
      else if (!app.isQuitting) app.quit();
    });
  });
}

async function createWindow() {
  try {
    const port = await startServer();
    if (app.isQuitting) return;
    window = new BrowserWindow({
      width: 1180,
      height: 820,
      backgroundColor: "#090a12",
      autoHideMenuBar: true,
    });
    await window.loadURL(`http://127.0.0.1:${port}`);
  } catch (error) {
    dialog.showErrorBox("Habit Quest could not start", error.message);
    app.quit();
  }
}

app.whenReady().then(createWindow);
app.on("before-quit", () => {
  app.isQuitting = true;
  if (server && !server.killed) server.kill();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
