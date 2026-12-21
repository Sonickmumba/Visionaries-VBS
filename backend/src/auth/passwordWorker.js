import { parentPort } from "node:worker_threads";
import bcrypt from "bcryptjs";

parentPort.on("message", ({ operation, password, parameter }) => {
  try {
    const result = operation === "compare"
      ? bcrypt.compareSync(password, parameter)
      : bcrypt.hashSync(password, parameter);
    parentPort.postMessage({ result });
  } catch {
    parentPort.postMessage({ failed: true });
  }
});
