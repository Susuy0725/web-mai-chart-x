const encoder = new TextEncoder();
const FRAME_SIZE = 16 * 1024;
export const MAX_CHART_BYTES = 16 * 1024 * 1024;

/** Send one chart over an ordered data channel, including framing in its byte budget. */
export async function sendChartMessage(channel, json, bytes, maxSize) {
    if (bytes.length <= maxSize) {
        channel.send(json);
        return;
    }

    const limit = Math.min(FRAME_SIZE, maxSize);
    const id = crypto.randomUUID();
    const chunk = { action: 'chart_chunk', id, index: 0, data: '' };
    // There can be at most one chunk per input byte. Reserve room for the widest index.
    const headerSize = JSON.stringify({ ...chunk, index: bytes.length - 1 }).length;
    const chunkSize = 3 * Math.floor((limit - headerSize) / 4);
    const totalChunks = Math.ceil(bytes.length / chunkSize);
    const start = JSON.stringify({ action: 'chart_start', id, totalBytes: bytes.length, totalChunks });
    const end = JSON.stringify({ action: 'chart_end', id });
    if (chunkSize <= 0 || start.length > limit || end.length > limit) {
        throw new Error('Data channel message limit is too small for chart transfer');
    }
    channel.send(start);
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        while (channel.readyState === 'open' && channel.bufferedAmount > 65536) {
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        if (channel.readyState !== 'open') throw new Error('Chart transfer disconnected');
        const slice = bytes.subarray(offset, offset + chunkSize);
        chunk.data = btoa(String.fromCharCode(...slice));
        channel.send(JSON.stringify(chunk));
        chunk.index++;
    }
    channel.send(end);
}

export function encodeChart(data) {
    const json = JSON.stringify({ action: 'chart', data });
    return { json, bytes: encoder.encode(json) };
}

export class ChartReceiver {
    pending = null;
    revision = -1;

    receive(message) {
        if (message.action === 'chart_start') {
            const { id, totalChunks, totalBytes } = message;
            this.pending = null;
            if (typeof id !== 'string' || !Number.isSafeInteger(totalChunks) || totalChunks < 1 ||
                !Number.isSafeInteger(totalBytes) || totalBytes < totalChunks) throw new Error('Invalid chart transfer');
            if (totalBytes > MAX_CHART_BYTES) throw new Error('Chart exceeds maximum size');
            this.pending = { id, totalChunks, totalBytes, parts: [], size: 0 };
            return;
        }
        if (message.action !== 'chart') {
            const transfer = this.pending;
            try {
                if (!transfer || transfer.id !== message.id) throw new Error('Unexpected chart transfer');
                if (message.action === 'chart_chunk') {
                    if (message.index !== transfer.parts.length || message.index >= transfer.totalChunks ||
                        typeof message.data !== 'string' || !message.data.length) throw new Error('Invalid chart chunk');
                    const part = Uint8Array.from(atob(message.data), char => char.charCodeAt(0));
                    transfer.size += part.length;
                    if (transfer.size > transfer.totalBytes) throw new Error('Chart exceeds declared size');
                    transfer.parts.push(part);
                    return;
                }
                if (message.action !== 'chart_end' || transfer.size !== transfer.totalBytes ||
                    transfer.parts.length !== transfer.totalChunks) throw new Error('Incomplete chart transfer');
                const bytes = new Uint8Array(transfer.size);
                let offset = 0;
                for (const part of transfer.parts) {
                    bytes.set(part, offset);
                    offset += part.length;
                }
                message = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
                if (message?.action !== 'chart' || !message.data) throw new Error('Invalid chart message');
            } catch (error) {
                this.pending = null;
                throw error;
            }
        }
        this.pending = null;
        const revision = message.data?.revision;
        if (Number.isSafeInteger(revision)) {
            if (revision <= this.revision) return;
            this.revision = revision;
        }
        return message;
    }
}
