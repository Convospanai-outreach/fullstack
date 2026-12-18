// src/lib/logger.ts
import { createRequire } from "module";
import { RequestContext } from "./requestContext";

const require = createRequire(import.meta.url);
type Logger = {
  info: (...args: any[]) => void;
  warn: (...args: any[]) => void;
  error: (...args: any[]) => void;
  debug: (...args: any[]) => void;
};

let loggerInstance: Logger;

const isNodeServer = typeof window === 'undefined' && process.env['NEXT_RUNTIME'] !== 'edge';

if (isNodeServer) {
  // require at runtime on server only (avoids bundling into Edge)
  const winston = require('winston');
  // Lines logged while a request is being handled carry its id, so they can be found together.
  const addCorrelationId = winston.format((info: Record<string, unknown>) => {
    const context = RequestContext.get();
    if (context) {
      info['requestId'] = context.requestId;
      info['correlationId'] = context.correlationId;
    }
    return info;
  });
  loggerInstance = winston.createLogger({
    level: 'info',
    format: winston.format.combine(addCorrelationId(), winston.format.json()),
    transports: [new winston.transports.Console()],
  });
  loggerInstance.debug = loggerInstance.info; // Map debug to info for winston
} else {
  // Edge/middleware/browser fallback: no-op logger
  loggerInstance = {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

// Support both named and default exports to prevent build failures
export const logger = loggerInstance;
export const logWorker = (id: string, status: string, meta: Record<string, any> = {}) => {
  loggerInstance.info(`[Worker] ${id}: ${status}`, { id, status, ...meta, category: "worker" });
};
export default loggerInstance;
