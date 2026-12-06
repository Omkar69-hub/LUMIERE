import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import rateLimit from 'express-rate-limit';

process.env.DATABASE_URL =
    'postgresql://test@127.0.0.1:1/proxy_test_unused';

const { createApp } = await import('../src/app.js');

const origin = 'https://localhost:8443';

function probe(trustedProxyIp?: string) {
    const app = createApp(
        origin, undefined, undefined, trustedProxyIp
    );

    app.get('/__proxy-test', (req, res) => {
        res.json({ ip: req.ip });
    });

    return app;
}

test('Default configuration ignores forwarded IP', async () => {
    const app = probe();

    const res = await request(app)
        .get('/__proxy-test')
        .set('X-Forwarded-For', '198.51.100.10')
        .expect(200);

    assert.notEqual(res.body.ip, '198.51.100.10');
});

test('Untrusted peer cannot spoof client IP', async () => {
    const app = probe('10.203.47.2');

    const res = await request(app)
        .get('/__proxy-test')
        .set('X-Forwarded-For', '198.51.100.10')
        .expect(200);

    assert.notEqual(res.body.ip, '198.51.100.10');
});

test('Designated proxy can forward client IP', async () => {
    const app = probe('127.0.0.1');

    const res = await request(app)
        .get('/__proxy-test')
        .set('X-Forwarded-For', '198.51.100.10')
        .expect(200);

    assert.equal(res.body.ip, '198.51.100.10');
});

test('Trust stops after one proxy hop', async () => {
    const app = probe('127.0.0.1');

    const res = await request(app)
        .get('/__proxy-test')
        .set('X-Forwarded-For',
            '203.0.113.50, 198.51.100.10')
        .expect(200);

    assert.equal(res.body.ip, '198.51.100.10');
});

test('Unsafe proxy configurations are rejected', () => {
    for (const value of [
        '',
        'true',
        '0.0.0.0/0',
        '10.203.47.0/28',
        'invalid'
    ]) {
        assert.throws(
            () => probe(value),
            /TRUSTED_PROXY_IP/
        );
    }
});

test('Rate limits separate trusted client addresses', async () => {
    const app = probe('127.0.0.1');

    app.get('/__rate-test',
        rateLimit({
            windowMs: 60000,
            limit: 2,
            standardHeaders: 'draft-7',
            legacyHeaders: false
        }),
        (_req, res) => res.json({ ok: true })
    );

    const hit = (ip: string) =>
        request(app)
            .get('/__rate-test')
            .set('X-Forwarded-For', ip);

    await hit('198.51.100.10').expect(200);
    await hit('198.51.100.10').expect(200);
    await hit('198.51.100.10').expect(429);

    await hit('198.51.100.20').expect(200);
});
