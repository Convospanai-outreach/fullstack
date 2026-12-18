import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

interface RequestContextData {
    correlationId: string;
    // Ours, unlike correlationId, which a caller can set with a header. Filled in by run().
    requestId?: string;
    request?: Request;
    userId?: string;
    teamId?: string;
}

export class RequestContext {
    private static storage = new AsyncLocalStorage<RequestContextData>();

    static run<T>(data: RequestContextData, fn: () => T): T {
        return this.storage.run({ ...data, requestId: randomUUID() }, fn);
    }

    static get(): RequestContextData | undefined {
        return this.storage.getStore();
    }

    static getCorrelationId(): string | undefined {
        return this.storage.getStore()?.correlationId;
    }
}
