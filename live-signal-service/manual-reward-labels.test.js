const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { privateKeyToAccount } = require('viem/accounts');

test('reward labels require a fresh teacher signature and persist across restart', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-label-test-'));
    const teacher = privateKeyToAccount('0x' + '11'.repeat(32));
    const outsider = privateKeyToAccount('0x' + '22'.repeat(32));
    fs.copyFileSync(path.join(__dirname, 'server.js'), path.join(folder, 'server.js'));
    fs.writeFileSync(path.join(folder, 'reward-label-auth.js'), `module.exports = { isTeacher: async address => address.toLowerCase() === '${teacher.address.toLowerCase()}' };`);
    const listener = net.createServer();
    await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
    const port = listener.address().port;
    await new Promise(resolve => listener.close(resolve));
    const stateFile = path.join(folder, "persistent-state.json");
    const previousState = {
        tokenGrantLedger: { "0xabc": { amount: 7, source: "existing" } },
        deletedQuizzes: { "0xabc:1": { quizId: 1 } },
        pendingCreatedQuizzes: { "0xabc:2": { quizId: 2, title: "existing" } },
        activityLogs: [{ id: "old-log", createdAt: "2026-01-01T00:00:00Z" }],
        rewardPayoutEntries: [{ id: "old-payout", quizId: 1, studentAddress: "0xabc" }],
        surveyRewardEntries: [{ id: "old-survey", address: "0xabc", campaignKey: "existing" }],
    };
    fs.writeFileSync(stateFile, JSON.stringify(previousState));
    const base = `http://127.0.0.1:${port}`;
    const origin = 'https://bongore.github.io';
    const sourceAddress = '0x' + '33'.repeat(20);
    let child;
    const start = async () => {
        child = spawn(process.execPath, [path.join(folder, 'server.js')], {
            env: { ...process.env, PORT: String(port), LIVE_SIGNAL_STATE_FILE: stateFile, NODE_PATH: path.join(__dirname, 'node_modules') + path.delimiter + (process.env.NODE_PATH || '') },
            windowsHide: true, stdio: 'ignore',
        });
        for (let i = 0; i < 100; i++) {
            try { if ((await fetch(base + '/healthz')).ok) return; } catch (_) {}
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error('server did not start');
    };
    const stop = async () => {
        if (!child || child.exitCode !== null) return;
        const exited = new Promise(resolve => child.once('exit', resolve)); child.kill(); await exited;
    };
    const request = (url, body, requestOrigin = origin) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', origin: requestOrigin }, body: JSON.stringify(body) });
    const challenge = async (account, marked) => (await request('/manual-reward-labels/challenge', { sourceAddress, quizId: 0, actorAddress: account.address, marked })).json();
    try {
        await start();
        assert.equal((await request('/manual-reward-labels', { sourceAddress, quizId: 0, marked: true })).status, 401);
        let c = await challenge(teacher, true);
        let signature = await outsider.signMessage({ message: c.message });
        assert.equal((await request('/manual-reward-labels', { id: c.id, signature })).status, 401);
        assert.equal((await request('/manual-reward-labels', { id: c.id, signature })).status, 401);
        c = await challenge(outsider, true);
        signature = await outsider.signMessage({ message: c.message });
        assert.equal((await request('/manual-reward-labels', { id: c.id, signature })).status, 403);
        c = await challenge(teacher, true);
        signature = await teacher.signMessage({ message: c.message });
        assert.equal((await request('/manual-reward-labels', { id: c.id, signature }, 'https://example.com')).status, 401);
        c = await challenge(teacher, true);
        signature = await teacher.signMessage({ message: c.message });
        assert.equal((await request('/manual-reward-labels', { id: c.id, signature })).status, 200);
        assert.equal((await request('/manual-reward-labels', { id: c.id, signature })).status, 401);
        assert.equal(JSON.parse(fs.readFileSync(stateFile, "utf8")).manualRewardLabels[`${sourceAddress}:0`].markedBy, teacher.address.toLowerCase());
        const retained = JSON.parse(fs.readFileSync(stateFile, "utf8"));
        assert.equal(retained.tokenGrantLedger["0xabc"].amount, 7);
        assert.equal(retained.deletedQuizzes["0xabc:1"].quizId, 1);
        assert.equal(retained.pendingCreatedQuizzes["0xabc:2"].title, "existing");
        assert.equal(retained.activityLogs[0].id, "old-log");
        assert.equal(retained.rewardPayoutEntries[0].id, "old-payout");
        assert.equal(retained.surveyRewardEntries[0].id, "old-survey");
        await stop(); await start();
        let result = await (await fetch(base + '/manual-reward-labels')).json();
        assert.equal(result.labels[`${sourceAddress}:0`].markedBy, teacher.address.toLowerCase());
        c = await challenge(teacher, false);
        signature = await teacher.signMessage({ message: c.message });
        result = await (await request('/manual-reward-labels', { id: c.id, signature })).json();
        assert.equal(result.labels[`${sourceAddress}:0`], undefined);
    } finally {
        await stop();
        fs.rmSync(folder, { recursive: true, force: true });
    }
});
