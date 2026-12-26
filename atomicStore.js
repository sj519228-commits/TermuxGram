const fs = require("fs");
const path = require("path");

const queues = new Map();

function enqueue(key, task) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.then(task, task);
  queues.set(key, next.catch(() => {}));
  return next;
}

function writeJsonAtomic(filePath, data) {
  const abs = path.resolve(filePath);
  const dir = path.dirname(abs);
  const tmp = path.join(dir, `.${path.basename(abs)}.${process.pid}.${Date.now()}.tmp`);
  const payload = JSON.stringify(data, null, 2);

  return enqueue(abs, async () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, payload, "utf8");
    fs.renameSync(tmp, abs);
  });
}

module.exports = { writeJsonAtomic };
