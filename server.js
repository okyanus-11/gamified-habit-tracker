const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const DATA_FILE = process.env.HABIT_DATA_FILE || path.join(__dirname, "data.json");
const sessions = new Map();
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FIXED_HABITS = [
  { id: "workout", title: "Working Out", icon: "🏋️" },
  { id: "study", title: "School / Studying / Job", icon: "📚" },
  { id: "teeth", title: "Brushing Teeth", icon: "🪥" },
  { id: "water", title: "Hydration", icon: "💧" },
  { id: "shower", title: "Showering", icon: "🚿" },
];
app.use(express.json({ limit: "16kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.use("/api", (req, res, next) => {
  if (req.path === "/signup" || req.path === "/login") return next();
  const match = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "");
  const session = match ? sessions.get(match[1]) : null;
  if (!session || session.expiresAt <= Date.now()) {
    if (match) sessions.delete(match[1]);
    return res.status(401).json({ error: "Please log in again." });
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  sessions.delete(match[1]);
  sessions.set(match[1], session);
  req.authenticatedUserId = session.userId;
  next();
});

function createSession(userId) {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(token);
  }
  while (sessions.size >= 5000) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { userId, expiresAt: now + SESSION_TTL_MS });
  return token;
}
class DataStoreError extends Error {
  constructor(message) {
    super(message);
    this.name = "DataStoreError";
  }
}

function readData() {
  if (!fs.existsSync(DATA_FILE)) return { users: [] };
  let data;
  try {
    data = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new DataStoreError("The local habit data file contains invalid JSON.");
    }
    throw error;
  }
  if (
    !data ||
    typeof data !== "object" ||
    !Array.isArray(data.users) ||
    data.users.some((user) =>
      !user ||
      typeof user !== "object" ||
      typeof user.id !== "string" ||
      typeof user.username !== "string" ||
      !Array.isArray(user.habits)
    )
  ) {
    throw new DataStoreError("The local habit data file has an invalid structure.");
  }
  return data;
}
function writeData(data) { const temp = `${DATA_FILE}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`; fs.writeFileSync(temp, JSON.stringify(data, null, 2), { mode: 0o600 }); fs.renameSync(temp, DATA_FILE); }
function today() { const now = new Date(); const year = now.getFullYear(); const month = String(now.getMonth() + 1).padStart(2, "0"); const day = String(now.getDate()).padStart(2, "0"); return `${year}-${month}-${day}`; }
function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) { return { salt, hash: crypto.scryptSync(password, salt, 64).toString("hex") }; }
function safeUser(user) { const { passwordHash, passwordSalt, ...publicUser } = user; return publicUser; }
function isValidBirthdate(value) { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false; const [year, month, day] = value.split("-").map(Number); const birth = new Date(year, month - 1, day); return birth.getFullYear() === year && birth.getMonth() === month - 1 && birth.getDate() === day && birth <= new Date(); }
function ageFrom(birthdate) { const birth = new Date(`${birthdate}T00:00:00`); if (Number.isNaN(birth.getTime())) return -1; const now = new Date(); let age = now.getFullYear() - birth.getFullYear(); const passed = now.getMonth() > birth.getMonth() || (now.getMonth() === birth.getMonth() && now.getDate() >= birth.getDate()); return passed ? age : age - 1; }
app.post("/api/signup", (req, res) => {
  const { username, password, gender, birthdate } = req.body;
  const cleanUsername = typeof username === "string" ? username.trim() : "";
  if (!cleanUsername || cleanUsername.length > 32 || typeof password !== "string" || password.length < 6 || !gender || !birthdate) {
    return res.status(400).json({ error: "Enter a username (1–32 characters), password (at least 6 characters), gender and birthdate." });
  }
  if (!isValidBirthdate(birthdate)) return res.status(400).json({ error: "Enter a valid birthdate that is not in the future." });
  if (ageFrom(birthdate) < 13) return res.status(400).json({ error: "You must be at least 13 years old to create an account." });
  const data = readData();
  if (data.users.some((user) => user.username.toLowerCase() === cleanUsername.toLowerCase())) {
    return res.status(409).json({ error: "That username is already taken." });
  }
  const credentials = hashPassword(password);
  const user = { id: crypto.randomUUID(), username: cleanUsername, gender, birthdate, level: 1, exp: 0, totalExp: 0, habits: FIXED_HABITS.map((habit) => ({ ...habit, doneOn: null })), lastReset: today(), passwordHash: credentials.hash, passwordSalt: credentials.salt };
  data.users.push(user);
  writeData(data);
  const token = createSession(user.id);
  res.status(201).json({ user: safeUser(user), token });
});
app.post("/api/login", (req, res) => {
  const data = readData();
  const { username, password } = req.body;
  const normalizedUsername = typeof username === "string" ? username.trim().toLowerCase() : "";
  const user = data.users.find((item) => item.username.toLowerCase() === normalizedUsername);
  if (!user || typeof password !== "string") return res.status(401).json({ error: "Invalid username or password." });
  const candidate = Buffer.from(hashPassword(password, user.passwordSalt).hash, "hex");
  const stored = Buffer.from(user.passwordHash || "", "hex");
  if (candidate.length !== stored.length || !crypto.timingSafeEqual(candidate, stored)) {
    return res.status(401).json({ error: "Invalid username or password." });
  }
  if (user.lastReset !== today()) {
    user.habits.forEach((habit) => { habit.doneOn = null; });
    user.lastReset = today();
    writeData(data);
  }
  const token = createSession(user.id);
  res.json({ user: safeUser(user), token });
});
app.post("/api/habits/toggle", (req, res) => {
  const { habitId } = req.body;
  const data = readData();
  const user = data.users.find((item) => item.id === req.authenticatedUserId);
  if (!user) return res.status(404).json({ error: "User not found." });
  if (user.lastReset !== today()) {
    user.habits.forEach((item) => { item.doneOn = null; });
    user.lastReset = today();
  }
  const habit = user.habits.find((item) => item.id === habitId);
  if (!habit) return res.status(404).json({ error: "Habit not found." });
  const wasDone = habit.doneOn === today();
  const delta = wasDone ? -10 : 10;
  habit.doneOn = wasDone ? null : today();
  user.totalExp = Math.max(0, (Number(user.totalExp) || 0) + delta);
  user.level = Math.floor(user.totalExp / 100) + 1;
  user.exp = user.totalExp % 100;
  writeData(data);
  res.json({ user: safeUser(user), gained: delta });
});
app.post("/api/habits", (req, res) => {
  const { title } = req.body;
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (!cleanTitle || cleanTitle.length > 80) return res.status(400).json({ error: "A habit title (1–80 characters) is required." });
  const data = readData();
  const user = data.users.find((item) => item.id === req.authenticatedUserId);
  if (!user) return res.status(404).json({ error: "User not found." });
  if (user.habits.length >= 100) return res.status(409).json({ error: "You can keep up to 100 habits on one account." });
  user.habits.push({ id: crypto.randomUUID(), title: cleanTitle, icon: "⚡", doneOn: null });
  writeData(data);
  res.json({ user: safeUser(user) });
});
app.post("/api/logout", (req, res) => {
  const match = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "");
  if (match) sessions.delete(match[1]);
  res.status(204).end();
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof DataStoreError) {
    console.error(error.message);
    return res.status(503).json({
      error: "Local habit data could not be read. The file was left unchanged.",
    });
  }
  console.error("Unhandled request error:", error);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
    ? error.status
    : 500;
  const message = status === 413
    ? "Request body is too large."
    : "An unexpected server error occurred.";
  return res.status(status).json({ error: message });
});

if (require.main === module) {
  const server = app.listen(PORT, "127.0.0.1", () => {
    const address = server.address();
    if (typeof process.send === "function" && address && typeof address === "object") {
      process.send({ type: "listening", host: address.address, port: address.port });
    }
    console.log(`Habit Tracker running at http://127.0.0.1:${address.port}`);
  });
}

module.exports = { app, sessions };
