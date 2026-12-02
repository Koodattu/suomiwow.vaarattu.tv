// This one-shot service shares the database network namespace. Loopback permits
// first-user initialization on a fresh replica set without a published port.
const secrets = JSON.parse(require("fs").readFileSync("/run/secrets/database.json", "utf8"));
const admin = db.getSiblingDB("admin");
function authenticate() {
  try { return admin.auth("trackerAdmin", secrets.admin).ok === 1; }
  catch { return false; }
}
const existing = authenticate();
if (!admin.hello().setName) {
  const result = admin.runCommand({ replSetInitiate: { _id: "rs0", members: [{ _id: 0, host: "mongo:27017" }] } });
  if (!result.ok && result.codeName !== "AlreadyInitialized") throw new Error("Replica set initialization failed");
}
const deadline = Date.now() + 120000;
while (!admin.hello().isWritablePrimary) {
  if (Date.now() >= deadline) throw new Error("Primary unavailable");
  sleep(500);
}
if (!existing) {
  admin.createUser({ user: "trackerAdmin", pwd: secrets.admin, roles: ["root"] });
  if (!authenticate()) throw new Error("Database administrator authentication failed");
}
const app = db.getSiblingDB("wow_guild_tracker");
if (!app.getUser("tracker")) app.createUser({ user: "tracker", pwd: secrets.app, roles: ["readWrite"] });
if (!admin.getUser("trackerBackup")) admin.createUser({ user: "trackerBackup", pwd: secrets.backup, roles: ["backup"] });
