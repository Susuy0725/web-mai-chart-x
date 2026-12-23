import assert from 'node:assert/strict';
import test from 'node:test';
import { ChartReceiver, MAX_CHART_BYTES, encodeChart, sendChartMessage } from '../Scripts/sync/chartTransfer.js';
import { RoomSync } from '../Scripts/sync/roomSync.js';

function makeChannel(limit) {
    return {
        readyState: 'open',
        messages: [],
        send(json) {
            assert.ok(Buffer.byteLength(json) <= limit);
            this.messages.push(JSON.parse(json));
        }
    };
}

test('each peer uses its own exact wire limit, including UTF-8 and JSON headers', async () => {
    const data = { fullMaidata: '難🎵'.repeat(3000), revision: 1 };
    const { bytes } = encodeChart(data);
    const room = new RoomSync();
    const limits = [bytes.length, bytes.length - 1, 300];
    const channels = limits.map(makeChannel);
    channels.forEach((channel, id) => room.peers.set(id, {
        channel, pc: { sctp: { maxMessageSize: limits[id] } }
    }));
    await room.sendChart(data);
    assert.equal(channels[0].messages.length, 1);
    for (const channel of channels.slice(1)) {
        assert.equal(channel.messages[0].action, 'chart_start');
        const receiver = new ChartReceiver();
        const applied = channel.messages.map(message => receiver.receive(message)).filter(Boolean);
        assert.deepEqual(applied, channels[0].messages);
        assert.equal(receiver.pending, null);
        assert.equal(receiver.receive({ action: 'chart', data: { revision: 0 } }), undefined);
    }
});

test('incomplete transfer never applies and the next complete revision can be received', async () => {
    const data = { fumen: '1,2,3,4,'.repeat(100), revision: 2 };
    const { json, bytes } = encodeChart(data);
    const channel = makeChannel(256);
    await sendChartMessage(channel, json, bytes, 256);
    const [start, first] = channel.messages;
    const receiver = new ChartReceiver();
    receiver.receive(start);
    receiver.receive(first);
    assert.throws(() => receiver.receive(channel.messages.at(-1)), /Incomplete/);
    assert.equal(receiver.pending, null);
    const received = channel.messages.map(message => receiver.receive(message)).filter(Boolean);
    assert.deepEqual(received, [JSON.parse(json)]);
});

test('closing a backpressured channel interrupts a chart before chart_end', async () => {
    const channel = makeChannel(256);
    channel.bufferedAmount = 70000;
    const { json, bytes } = encodeChart({ fumen: '1,'.repeat(1000) });
    const transfer = sendChartMessage(channel, json, bytes, 256);
    channel.readyState = 'closed';
    await assert.rejects(transfer, /disconnected/);
    assert.deepEqual(channel.messages.map(m => m.action), ['chart_start']);
});

test('ChartReceiver rejects transfers exceeding MAX_CHART_BYTES', () => {
    const receiver = new ChartReceiver();
    assert.throws(
        () => receiver.receive({
            action: 'chart_start',
            id: 'oversized',
            totalChunks: 1,
            totalBytes: MAX_CHART_BYTES + 1
        }),
        /Chart exceeds maximum size/
    );
    assert.equal(receiver.pending, null);
});
