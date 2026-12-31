const { test } = require('node:test');
const assert = require('node:assert/strict');
const { BlotatoTrigger } = require('../dist/nodes/Blotato/BlotatoTrigger.node');
const { n8n } = require('../package.json');

const trigger = new BlotatoTrigger();
const server = 'https://blotato.invalid';
const start = Date.parse('2026-12-30T00:00:00Z');

function message(id, ms, extra = {}) {
	return {
		id,
		text: 'Private sample',
		direction: 'incoming',
		platform: 'instagram',
		createdAt: new Date(start + ms).toISOString(),
		senderId: '555',
		...extra,
	};
}

function inbox(params = {}) {
	const parameters = {
		event: 'newMessage',
		platform: 'instagram',
		accountId: { value: '12345' },
		...params,
	};
	const node = { id: 'one', name: 'New Message', credentials: { blotatoApi: { id: 'key1' } } };
	const state = { node: {}, global: {} };
	const requests = [];
	const ctx = {
		getNode: () => node,
		getMode: () => 'trigger',
		getWorkflowStaticData: (type) => state[type],
		getNodeParameter: (name, fallback) => parameters[name] ?? fallback,
		getCredentials: async () => ({ server }),
		helpers: {
			async httpRequestWithAuthentication(type, options) {
				assert.equal(type, 'blotatoApi');
				assert.equal(options.method, 'GET');
				requests.push(structuredClone(options));
				return ctx.response(options);
			},
		},
	};
	async function poll(ms, response = []) {
		ctx.response = typeof response === 'function' ? response : () => ({ items: response });
		const now = Date.now;
		try {
			Date.now = () => start + ms;
			return await trigger.poll.call(ctx);
		} finally {
			Date.now = now;
		}
	}
	return { ctx, node, state, requests, parameters, poll };
}

test('the package registers a native polling trigger alongside the existing action node', () => {
	assert.ok(n8n.nodes.includes('dist/nodes/Blotato/BlotatoTrigger.node.js'));
	assert.ok(n8n.nodes.includes('dist/nodes/Blotato/Blotato.node.js'));
	assert.equal(trigger.description.polling, true);
	assert.deepEqual(trigger.description.inputs, []);
	assert.equal(trigger.description.credentials[0].name, 'blotatoApi');
});

test('first poll skips history, emits incoming DMs oldest first and excludes replies', async () => {
	const { poll, requests, state } = inbox();
	const old = message('old', -10);
	assert.equal(await poll(0, [old]), null);
	const newer = message('new', 5, { text: '', payload: 'GUIDE', conversationId: null });
	const first = message('first', 2);
	const rows = [newer, message('out', 4, { direction: 'outgoing' }), first, old];
	assert.deepEqual(await poll(10, rows), [
		[first, newer].map((row) => ({ json: { ...row, accountId: '12345' } })),
	]);
	assert.equal(await poll(20, rows), null);
	assert.equal(requests[0].url, server + '/v2/messages');
	assert.deepEqual(requests[0].qs, { accountId: '12345', platform: 'instagram', limit: 250 });
	assert.doesNotMatch(JSON.stringify(state), /Private sample|GUIDE/);
});

test('manual mode returns the latest incoming DM across pages without changing state', async () => {
	const { poll, ctx, state } = inbox();
	await poll(0);
	const before = structuredClone(state);
	ctx.getMode = () => 'manual';
	const row = message('preview', -1000);
	const result = await poll(10, ({ qs }) =>
		qs.cursor
			? { items: [row, message('old', -2000)] }
			: { items: [message('out', 2, { direction: 'outgoing' })], cursor: 'next' },
	);
	assert.deepEqual(result, [[{ json: { ...row, accountId: '12345' } }]]);
	assert.equal(await poll(20), null);
	assert.deepEqual(state, before);
});

test('identical timestamps and repeated rows across a 251-message burst survive restart', async () => {
	const { poll, state } = inbox();
	assert.equal(await poll(0), null);
	const rows = Array.from({ length: 251 }, (_, i) => message('id' + i, 5));
	const response = ({ qs }) =>
		qs.cursor ? { items: rows.slice(249) } : { items: rows.slice(0, 250), cursor: 'more' };
	const [items] = await poll(10, response);
	assert.equal(items.length, 251);
	assert.equal(new Set(items.map((i) => i.json.id)).size, 251);
	const restarted = inbox();
	Object.assign(restarted.state, JSON.parse(JSON.stringify(state)));
	assert.equal(await restarted.poll(30, response), null);
	const [[late]] = await restarted.poll(50, [...rows.slice(0, 2), message('late', 5)]);
	assert.equal(late.json.id, 'late');
});

test('keeps a bounded overlap, catches a delayed DM and reads across a long polling gap', async () => {
	const { poll, state } = inbox();
	await poll(0);
	await poll(60000, [message('a', 50000)]);
	const [[delayed]] = await poll(120000, [message('a', 50000), message('b', 30000)]);
	assert.equal(delayed.json.id, 'b');
	const [[gap]] = await poll(3600000, [
		message('c', 200000),
		message('a', 50000),
		message('b', 30000),
	]);
	assert.equal(gap.json.id, 'c');
	assert.deepEqual(state.node.messages.seen, []);
	assert.equal(await poll(3660000, [message('c', 200000)]), null);
});

test('failed second page preserves the prior checkpoint for a complete retry', async () => {
	const { poll, state } = inbox();
	await poll(0);
	const before = structuredClone(state);
	const page = { items: [message('a', 5)], cursor: 'next' };
	await assert.rejects(
		poll(10, ({ qs }) => {
			if (qs.cursor) throw Object.assign(new Error('Limited'), { statusCode: 429 });
			return page;
		}),
		/reduce the number/,
	);
	assert.deepEqual(state, before);
	const [items] = await poll(20, ({ qs }) => (qs.cursor ? { items: [message('b', 3)] } : page));
	assert.deepEqual(
		items.map((i) => i.json.id),
		['b', 'a'],
	);
});

test('Facebook requires the selected Page and ignores wrong, missing and outgoing recipients', async () => {
	const { poll, parameters, requests } = inbox({ platform: 'facebook' });
	await assert.rejects(poll(0), /Facebook Page/);
	assert.equal(requests.length, 0);
	parameters.facebookPageId = { value: '900' };
	await poll(0);
	const fb = { platform: 'facebook', recipientId: '900' };
	const [[item]] = await poll(20, [
		message('foreign', 10, { ...fb, recipientId: '901' }),
		message('out', 9, { ...fb, direction: 'outgoing' }),
		message('missing', 8, { platform: 'facebook' }),
		message('ig', 7),
		message('right', 6, fb),
	]);
	assert.equal(item.json.id, 'right');
	assert.deepEqual(requests[0].qs, { platform: 'facebook', accountId: '12345', limit: 250 });
	parameters.facebookPageId = '901';
	assert.equal(await poll(30, [message('foreign', 10, { ...fb, recipientId: '901' })]), null);
});

test('changing the account or credential establishes a fresh baseline', async () => {
	const { poll, parameters, node } = inbox();
	await poll(0);
	parameters.accountId = '987';
	assert.equal(await poll(10, [message('other', 5)]), null);
	node.credentials.blotatoApi.id = 'key2';
	assert.equal(await poll(20, [message('other', 15)]), null);
	const [[item]] = await poll(30, [message('new', 25)]);
	assert.equal(item.json.accountId, '987');
});

test('bad timestamps, invalid lists and cursor loops leave progress unchanged', async () => {
	const { poll, state } = inbox();
	await poll(0);
	const before = structuredClone(state);
	await assert.rejects(poll(1, [message('x', 0, { createdAt: 'invalid' })]), /timestamp/);
	await assert.rejects(
		poll(2, () => ({ items: null })),
		/invalid message list/,
	);
	await assert.rejects(
		poll(3, () => ({ items: [], cursor: 'loop' })),
		/repeated message cursor/,
	);
	assert.deepEqual(state, before);
});

test('activation survives n8n discarding the initial node cursor before the first scheduled poll', async () => {
	const { poll, state } = inbox();
	await poll(0, [message('old', -2)]);
	state.node = {};
	const result = await poll(60000, [message('during', 1000), message('old', -2)]);
	assert.equal(result?.[0][0].json.id, 'during');
	assert.equal(await poll(120000, [message('during', 1000)]), null);
});

test('a temporarily empty page does not cause the same DM to trigger twice', async () => {
	const { poll } = inbox();
	await poll(0);
	const messages = [message('one', 30000)];
	assert.equal((await poll(60000, messages))[0].length, 1);
	assert.equal(await poll(120000, []), null);
	assert.equal(await poll(180000, messages), null);
});

function comment(id, ms, extra = {}) {
	return {
		id,
		accountId: '12345',
		platform: 'instagram',
		createdAt: new Date(start + ms).toISOString(),
		text: 'Audience sample',
		authorId: null,
		postId: null,
		parentCommentId: null,
		status: 'posted',
		isAuthor: false,
		...extra,
	};
}

const comments = { event: 'newComment' };

test('New Comment is opt-in and hides Page and message fields', () => {
	const field = (name) => trigger.description.properties.find((p) => p.name === name);
	assert.equal(field('event').default, 'newMessage');
	assert.ok(field('event').options.some((o) => o.value === 'newComment'));
	assert.equal(field('includeReplies').default, false);
	for (const name of ['includeReplies', 'commentFilters'])
		assert.deepEqual(field(name).displayOptions.show.event, ['newComment']);
	for (const name of ['facebookPageId', 'messageNotice'])
		assert.deepEqual(field(name).displayOptions.show.event, ['newMessage']);
});

test('only new posted top-level audience comments start the default trigger', async () => {
	const { poll, requests, state } = inbox(comments);
	assert.equal(await poll(0, [comment('old', -10)]), null);
	state.node = {}; // n8n can discard the activation probe cursor
	const early = comment('first', 1);
	const later = comment('later', 5);
	const rows = [
		comment('future', 21),
		comment('self', 11, { isAuthor: true }),
		comment('reply', 10, { parentCommentId: 'first' }),
		comment('account', 9, { accountId: '987' }),
		comment('platform', 8, { platform: 'facebook' }),
		...['failed', 'deleted', 'processing', 'queued'].map((status) =>
			comment(status, 7, { status }),
		),
		later,
		early,
		comment('old', -10),
	];
	assert.deepEqual(await poll(15, rows), [[{ json: early }, { json: later }]]);
	assert.equal(await poll(20, rows), null);
	assert.equal(requests[1].url, server + '/v2/comments');
	assert.deepEqual(requests[1].qs, {
		platform: 'instagram',
		accountId: '12345',
		limit: 250,
		since: new Date(start).toISOString(),
		until: new Date(start + 15).toISOString(),
	});
	assert.doesNotMatch(JSON.stringify(state), /Audience sample/);
});

test('manual comment preview scans past own comments and replies without moving the cursor', async () => {
	const { ctx, poll, state, requests } = inbox(comments);
	await poll(0);
	const before = structuredClone(state);
	ctx.getMode = () => 'manual';
	const top = comment('preview', -4);
	assert.deepEqual(
		await poll(10, ({ qs }) =>
			qs.cursor
				? { items: [top, comment('older', -5)] }
				: {
						items: [
							comment('own', 5, { isAuthor: true }),
							comment('reply', 2, { parentCommentId: 'preview' }),
						],
						cursor: 'more',
					},
		),
		[[{ json: top }]],
	);
	assert.equal(requests.at(-1).qs.since, undefined);
	assert.equal(requests.at(-1).qs.until, undefined);
	assert.deepEqual(state, before);
});

test('Facebook comments can include audience replies without a Page and can use a submission ID', async () => {
	const { poll, requests } = inbox({
		...comments,
		platform: 'facebook',
		includeReplies: true,
		commentFilters: { postId: { value: 'submission_2' } },
	});
	await poll(0);
	const reply = comment('reply', 1, {
		platform: 'facebook',
		postId: 'published_2',
		parentCommentId: 'first',
	});
	assert.deepEqual(await poll(5, [{ ...reply, id: 'own', isAuthor: true }, reply]), [
		[{ json: reply }],
	]);
	assert.equal(requests[1].qs.postId, 'submission_2');
	assert.equal(requests[1].qs.parentCommentId, undefined);
});

test('changing event, replies or post starts fresh and an empty post never watches all posts', async () => {
	const { poll, parameters, requests } = inbox(comments);
	await poll(0);
	parameters.commentFilters = { postId: { value: '' } };
	await assert.rejects(poll(10), /remove the post filter/);
	assert.equal(requests.length, 1);
	parameters.commentFilters = { postId: 'post1' };
	assert.equal(await poll(20, [comment('prior', 15)]), null);
	parameters.includeReplies = true;
	assert.equal(await poll(30, [comment('prior', 25)]), null);
	parameters.event = 'newMessage';
	assert.equal(await poll(40, [message('prior', 35)]), null);
	assert.equal(requests.at(-1).qs.postId, undefined);
	parameters.event = 'newComment';
	assert.equal(await poll(50, [comment('prior', 45)]), null);
});

test('paginated comments retry as a unit, suppress overlaps on restart and catch delayed arrivals', async () => {
	const { poll, state, requests } = inbox(comments);
	await poll(0);
	const before = structuredClone(state);
	const rows = Array.from({ length: 251 }, (_, i) => comment('id' + i, 90000));
	const page = { items: rows.slice(0, 250), cursor: 'second' };
	await assert.rejects(
		poll(95000, ({ qs }) => {
			if (qs.cursor) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
			return page;
		}),
		/comment permissions/,
	);
	assert.deepEqual(state, before);
	const response = ({ qs }) => (qs.cursor ? { items: rows.slice(249) } : page);
	const [items] = await poll(100000, response);
	assert.equal(items.length, 251);
	assert.equal(new Set(items.map((i) => i.json.id)).size, 251);
	assert.deepEqual(requests.at(-1).qs, { ...requests.at(-2).qs, cursor: 'second' });
	const restarted = inbox(comments);
	Object.assign(restarted.state, structuredClone(state));
	assert.equal(await restarted.poll(360000, response), null);
	const late = comment('late', 85000);
	assert.deepEqual(await restarted.poll(380000, [rows[0], late]), [[{ json: late }]]);
	assert.equal(restarted.requests.at(-1).qs.since, new Date(start + 60000).toISOString());
	assert.equal(await restarted.poll(700000, []), null);
	assert.deepEqual(restarted.state.node.comments.seen, []);
});

test('the trigger scopes the published post picker to the selected account and platform', async () => {
	const { ctx, requests } = inbox(comments);
	ctx.response = () => ({
		items: [
			{ id: 'other', platform: 'facebook' },
			{ id: 'post1', platform: 'instagram' },
		],
		count: 2,
	});
	const list = await trigger.methods.listSearch.getPublishedPosts.call(ctx, 'guide');
	assert.equal(list.results[0].value, 'post1');
	assert.deepEqual(requests[0].qs, {
		platform: 'instagram',
		accountId: '12345',
		limit: 20,
		offset: 0,
		query: 'guide',
	});
});
