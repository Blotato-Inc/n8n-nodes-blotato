const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Blotato } = require('../dist/nodes/Blotato/Blotato.node');
const { BlotatoApi } = require('../dist/credentials/BlotatoApi.credentials');

const node = new Blotato();
const credential = new BlotatoApi();
const server = 'https://blotato.invalid';

function context(parameters, response) {
	const requests = [];
	return {
		requests,
		getNode: () => ({ name: 'Blotato' }),
		continueOnFail: () => false,
		getInputData: () => [{ json: {} }],
		getNodeParameter: (key, index, fallback) => parameters[key] ?? fallback,
		getCredentials: async (type) => {
			assert.equal(type, credential.name);
			return { server };
		},
		helpers: {
			async httpRequestWithAuthentication(type, options) {
				assert.equal(type, credential.name);
				requests.push(options);
				return typeof response === 'function' ? response(options) : response;
			},
		},
	};
}

test('release metadata matches the lockfile and has no runtime dependencies', () => {
	const pkg = require('../package.json');
	const lock = require('../package-lock.json');
	assert.equal(pkg.name, '@blotato/n8n-nodes-blotato');
	assert.equal(lock.version, pkg.version);
	assert.equal(lock.packages[''].version, pkg.version);
	assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
	assert.deepEqual(Object.keys(pkg.optionalDependencies ?? {}), []);
});

test('the editor allows media-only posts and untitled Discord text messages', () => {
	const fields = node.description.properties;
	const text = fields.filter((field) => field.name === 'postContentText');
	for (const platform of ['slack', 'discord', 'telegram']) {
		const visible = text.filter(
			({ displayOptions: { show, hide } }) =>
				(!show.platform || show.platform.includes(platform)) && !hide?.platform?.includes(platform),
		);
		assert.equal(visible.length, 1);
		assert.ok(!visible[0].required);
	}
	assert.ok(!fields.find((field) => field.name === 'discordTitle').required);
});

test('existing credentials and agent tools use the Blotato API key and client header', () => {
	assert.equal(node.description.usableAsTool, true);
	assert.ok(node.description.version.includes(2));
	assert.equal(credential.name, 'blotatoApi');
	assert.equal(node.description.credentials[0].name, credential.name);
	assert.equal(credential.test.request.url, '/v2/users/me');
	const headers = credential.authenticate.properties.headers;
	assert.equal(headers['blotato-api-key'], '={{$credentials?.apiKey}}');
	assert.equal(headers['x-blotato-client'], 'n8n');
});

for (const [name, parameters, timing] of [
	['immediate', {}, { useNextFreeSlot: false }],
	[
		'scheduled',
		{ options: { scheduledTime: '2030-01-02T12:00:00' } },
		{ scheduledTime: '2030-01-02T12:00:00Z', useNextFreeSlot: false },
	],
	['next slot', { useNextFreeSlot: true }, { useNextFreeSlot: true }],
	[
		'preserves both legacy timing settings for API validation',
		{ options: { scheduledTime: '2035-01-02T12:00:00Z' }, useNextFreeSlot: true },
		{ scheduledTime: '2035-01-02T12:00:00Z', useNextFreeSlot: true },
	],
]) {
	test('create post: ' + name, async () => {
		const ctx = context(
			{
				resource: 'post',
				operation: 'create',
				platform: 'bluesky',
				accountId: { value: 'account' },
				postContentText: 'Blotato test',
				postContentMediaUrls: 'https://example.invalid/a.png, https://example.invalid/b.png',
				...parameters,
			},
			{ postSubmissionId: 'submission' },
		);
		const output = await node.execute.call(ctx);
		assert.deepEqual(output, [
			[{ json: { postSubmissionId: 'submission' }, pairedItem: { item: 0 } }],
		]);
		assert.equal(ctx.requests.length, 1);
		const [request] = ctx.requests;
		assert.equal(request.method, 'POST');
		assert.equal(request.url, server + '/v2/posts');
		assert.deepEqual(request.body, {
			post: {
				accountId: 'account',
				target: { targetType: 'bluesky' },
				content: {
					text: 'Blotato test',
					platform: 'bluesky',
					mediaUrls: ['https://example.invalid/a.png', 'https://example.invalid/b.png'],
				},
			},
			...timing,
		});
	});
}

for (const [parameters, method, path, body] of [
	[{ resource: 'post', operation: 'get', postSubmissionId: 'sub' }, 'GET', '/posts/sub'],
	[
		{
			resource: 'media',
			operation: 'upload',
			useBinaryData: false,
			mediaUrl: 'https://example.invalid/test.jpg',
		},
		'POST',
		'/media',
		{ url: 'https://example.invalid/test.jpg' },
	],
	[
		{
			resource: 'source',
			operation: 'create',
			sourceType: 'text',
			sourceText: 'Test',
			customInstructions: 'Extract',
		},
		'POST',
		'/source-resolutions-v3',
		{ source: { sourceType: 'text', text: 'Test' }, customInstructions: 'Extract' },
	],
	[{ resource: 'source', operation: 'get', sourceId: 'src' }, 'GET', '/source-resolutions-v3/src'],
	[
		{
			resource: 'video',
			operation: 'create',
			templateId: { value: 'template' },
			prompt: 'Test',
			templateInputs: { value: { words: '["a","b"]' } },
		},
		'POST',
		'/videos/from-templates',
		{ templateId: 'template', prompt: 'Test', inputs: { words: ['a', 'b'] }, render: true },
	],
	[{ resource: 'video', operation: 'get', videoId: 'video' }, 'GET', '/videos/creations/video'],
	[{ resource: 'video', operation: 'delete', videoId: 'video' }, 'DELETE', '/videos/video'],
]) {
	test(method + ' ' + path, async () => {
		const ctx = context(parameters, { item: { status: 'done' } });
		const [[result]] = await node.execute.call(ctx);
		assert.equal(ctx.requests.length, 1);
		const [request] = ctx.requests;
		assert.equal(request.url, server + '/v2' + path);
		assert.equal(request.method, method);
		assert.deepEqual(request.body, body);
		assert.deepEqual(result.pairedItem, { item: 0 });
	});
}

for (const [method, path] of [
	['getAccounts', '/users/me/accounts'],
	['getSubaccounts', '/users/me/accounts/acct/subaccounts'],
	['getTemplates', '/videos/templates'],
	['getTemplateInputSchema', '/videos/templates'],
]) {
	test('authenticated lookup: ' + method, async () => {
		const ctx = context(
			{ platform: 'facebook', accountId: { value: 'acct' }, templateId: 'template' },
			{ items: [{ id: 'test', inputs: [{ name: 'title', type: { t: 'text' } }] }] },
		);
		const fn = node.methods.listSearch[method] ?? node.methods.resourceMapping[method];
		const output = await fn.call(ctx);
		assert.equal((output.results ?? output.fields).length, 1);
		assert.equal(ctx.requests[0].url, server + '/v2' + path);
		assert.equal(ctx.requests[0].method, 'GET');
	});
}

test('Create Visual warns about AI credit use before a template is selected', () => {
	const notice = node.description.properties.find((field) => field.name === 'visualCreditNotice');
	assert.equal(notice.type, 'notice');
	assert.deepEqual(notice.displayOptions, { show: { resource: ['video'], operation: ['create'] } });
	assert.match(notice.displayName, /AI images or videos/i);
	assert.match(notice.displayName, /credits/i);
	assert.match(notice.displayName, /Get Credit Balance/);
});

for (const [method, platform] of [
	['getAccounts', 'instagram'],
	['getAccounts', 'youtube'],
	['getSubaccounts', 'facebook'],
	['getYoutubePlaylists', 'youtube'],
	['getTemplates', ''],
	['getTemplateInputSchema', ''],
]) {
	const params = {
		resource: platform ? 'post' : 'video',
		operation: 'create',
		platform,
		accountId: { value: '123' },
		templateId: { value: 'demo' },
	};
	const label = [method, platform].filter(Boolean).join(' ');
	const load =
		node.methods.listSearch[method] ??
		node.methods.resourceMapping[method] ??
		node.methods.loadOptions[method];
	for (const [status, pattern] of [
		[401, /API key/i],
		[403, /permissions/i],
	]) {
		test(`${label} explains HTTP ${status} without exposing the response`, async () => {
			const ctx = context(params, () => {
				throw Object.assign(new Error('private-details'), {
					response: { status, data: { message: 'private-details' } },
				});
			});
			await assert.rejects(load.call(ctx), (error) => {
				assert.equal(error.httpCode, String(status));
				assert.match(error.message, pattern);
				assert.doesNotMatch(JSON.stringify(error), /private-details/);
				return true;
			});
			assert.equal(ctx.requests.length, 1);
		});
	}
	test(`${label} accepts an empty result`, async () => {
		const schema = method === 'getTemplateInputSchema';
		const ctx = context(params, { items: schema ? [{ id: 'demo', inputs: [] }] : [] });
		const result = await load.call(ctx);
		assert.deepEqual(result.results ?? result.fields ?? result, []);
		assert.equal(ctx.requests.length, 1);
	});
}

for (const [shape, pattern] of [
	[{ statusCode: 401 }, /API key/i],
	[{ httpCode: '402' }, /billing/i],
	[{ cause: { response: { status: 403 } } }, /permissions/i],
	[{ status: 429 }, /rate limit/i],
	[{}, /check the connection/i],
]) {
	test('template lookup handles ' + JSON.stringify(shape), async () => {
		const ctx = context({}, () => {
			throw Object.assign(new Error('private-details'), shape);
		});
		await assert.rejects(node.methods.listSearch.getTemplates.call(ctx), pattern);
	});
}

test('dependent lookups wait for a selection without calling the API', async () => {
	const ctx = context({ resource: 'post', platform: 'facebook' }, null);
	const pages = await node.methods.listSearch.getSubaccounts.call(ctx);
	assert.match(pages.results[0].name, /select an account/i);
	assert.deepEqual(await node.methods.resourceMapping.getTemplateInputSchema.call(ctx), { fields: [] });
	assert.equal(ctx.requests.length, 0);
});

const post = { resource: 'scheduledPost', scheduleId: { value: 'sch1' } };
const slot = { resource: 'postingSlot', slotId: 'slot1' };
const scheduledTime = '2099-05-01T10:00:00+08:00';
const schedule = {
	id: 'sch1',
	account: null,
	scheduledAt: scheduledTime,
	draft: {
		accountId: 'acct',
		target: { targetType: 'threads', replyControl: 'everyone' },
		content: {
			platform: 'threads',
			text: 'Original',
			mediaUrls: ['https://example.invalid/a.png'],
			additionalPosts: [{ text: 'Reply', mediaUrls: [] }],
		},
	},
};

test('Get Many pages through schedules without losing item links or exceeding the limit', async () => {
	const ctx = context({ ...post, operation: 'getAll', limit: 2 }, ({ qs }) =>
		qs.cursor ? { items: [{ id: 'b' }], cursor: 'more' } : { items: [schedule], cursor: 'next' },
	);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(
		out.map((item) => item.json),
		[schedule, { id: 'b' }],
	);
	assert.deepEqual(
		out.map((item) => item.pairedItem),
		[{ item: 0 }, { item: 0 }],
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[{ limit: 2 }, { limit: 1, cursor: 'next' }],
	);
	assert.ok(ctx.requests.every((r) => r.url === server + '/v2/schedules' && r.method === 'GET'));
});

test('Return All caps page size, stops on an empty list and rejects repeated cursors', async () => {
	const params = { ...post, operation: 'getAll', returnAll: true };
	const empty = context(params, { items: [] });
	assert.deepEqual(await node.execute.call(empty), [[]]);
	assert.equal(empty.requests[0].qs.limit, 50);
	const repeated = context(params, { items: [schedule], cursor: 'same' });
	await assert.rejects(node.execute.call(repeated), /repeated schedule cursor/);
	assert.equal(repeated.requests.length, 2);
});

test('Schedule pickers return IDs and cursor with a disconnected account and UTC slot times', async () => {
	const ctx = context({}, { items: [schedule], cursor: 'next' });
	const result = await node.methods.listSearch.getScheduledPosts.call(ctx, '', 'previous');
	assert.equal(result.paginationToken, 'next');
	assert.equal(ctx.requests[0].qs.cursor, 'previous');
	assert.equal(result.results[0].value, 'sch1');
	const slots = context({}, { items: [{ id: 'slot1', hour: 7, minute: 5, day: 'monday' }] });
	const result2 = await node.methods.listSearch.getPostingSlots.call(slots);
	assert.match(result2.results[0].name, /07:05 UTC/);
	assert.equal(result2.results[0].value, 'slot1');
});

test('Get reads a schedule ID and unwraps the schedule', async () => {
	const ctx = context({ ...post, operation: 'get', scheduleId: 'id/1' }, { schedule });
	const [[{ json }]] = await node.execute.call(ctx);
	assert.deepEqual(json, schedule);
	assert.equal(ctx.requests[0].url, server + '/v2/schedules/id%2F1');
});

test('Update time sends a single field, then reads the saved post', async () => {
	const ctx = context(
		{
			...post,
			operation: 'update',
			change: 'time',
			scheduledTime,
			contentChanges: { text: 'hidden' },
		},
		{ schedule },
	);
	const [[{ json }]] = await node.execute.call(ctx);
	assert.deepEqual(
		ctx.requests.map((r) => r.method),
		['PATCH', 'GET'],
	);
	assert.deepEqual(ctx.requests[0].body, { patch: { scheduledTime } });
	assert.deepEqual(json, schedule);
});

for (const change of ['both', 'content']) {
	test('Update preserves platform options, media and thread replies for ' + change, async () => {
		const ctx = context(
			{ ...post, operation: 'update', change, scheduledTime, contentChanges: { text: 'Edited' } },
			{ schedule },
		);
		await node.execute.call(ctx);
		assert.deepEqual(
			ctx.requests.map((r) => r.method),
			['GET', 'PATCH', 'GET'],
		);
		assert.deepEqual(ctx.requests[1].body, {
			patch: {
				...(change === 'both' ? { scheduledTime } : {}),
				draft: { ...schedule.draft, content: { ...schedule.draft.content, text: 'Edited' } },
			},
		});
		assert.equal(schedule.draft.content.text, 'Original');
	});
}

test('Explicit media removal preserves text and reports a failed follow-up without replaying PATCH', async () => {
	let reads = 0;
	const ctx = context(
		{ ...post, operation: 'update', change: 'content', contentChanges: { mediaUrls: '' } },
		({ method }) => {
			if (method === 'GET' && ++reads === 2) throw Error('Read failed');
			return { schedule };
		},
	);
	const [[{ json }]] = await node.execute.call(ctx);
	assert.deepEqual(ctx.requests[1].body.patch.draft.content, {
		...schedule.draft.content,
		mediaUrls: [],
	});
	assert.equal(json.updated, true);
	assert.match(json.warning, /follow-up/);
	assert.equal(ctx.requests.length, 3);
});

for (const [params, pattern] of [
	[
		{ ...post, operation: 'update', change: 'time', scheduledTime: '2000-01-01T00:00:00Z' },
		/future/,
	],
	[{ ...post, operation: 'update', change: 'content', contentChanges: {} }, /content field/],
	[{ ...post, operation: 'cancel', scheduleId: '' }, /schedule ID/],
	[{ ...slot, operation: 'replaceTargets', targets: {} }, /target/],
	[
		{
			...slot,
			operation: 'create',
			targets: { target: [{ platform: 'facebook' }] },
			hour: 24,
			minute: 0,
		},
		/UTC/,
	],
]) {
	test('Invalid ' + params.operation + ' makes no request (' + pattern.source + ')', async () => {
		const ctx = context(params);
		await assert.rejects(node.execute.call(ctx), pattern);
		assert.equal(ctx.requests.length, 0);
	});
}

const selectedTargets = [
	{ platform: 'facebook', accountId: 'abc', subaccountId: 'page' },
	{ platform: 'instagram', accountId: null, subaccountId: null },
];
const targets = { target: [selectedTargets[0], { platform: 'instagram' }] };
const timing = { day: 'monday', hour: 0, minute: 5 };
const slotPath = '/schedule/slots';
for (const [params, method, path, body, response, expected] of [
	[
		{ ...post, operation: 'cancel' },
		'DELETE',
		'/schedules/sch1',
		undefined,
		undefined,
		{ id: 'sch1', cancelled: true },
	],
	[
		{ ...slot, operation: 'getAll', limit: 1 },
		'GET',
		slotPath,
		undefined,
		{ items: [{ id: 'slot1' }, { id: 'slot2' }] },
		{ id: 'slot1' },
	],
	[
		{ ...slot, operation: 'create', ...timing, targets },
		'POST',
		slotPath,
		{ slots: [{ ...timing, selectedTargets }] },
		{ items: [{ id: 'slot1' }] },
		{ id: 'slot1' },
	],
	[
		{ ...slot, operation: 'replaceTargets', targets },
		'PATCH',
		slotPath + '/slot1',
		{ patch: { selectedTargets } },
		undefined,
		{ id: 'slot1', selectedTargets, updated: true },
	],
	[
		{ ...slot, operation: 'delete' },
		'DELETE',
		'/schedules/slots/slot1',
		undefined,
		undefined,
		{ id: 'slot1', deleted: true },
	],
	[
		{ ...slot, operation: 'nextAvailable', slotPlatform: 'instagram' },
		'POST',
		slotPath + '/next-available',
		selectedTargets[1],
		{ slot: { slotId: 'slot1', slotTime: scheduledTime } },
		{ slotId: 'slot1', slotTime: scheduledTime },
	],
]) {
	test(method + ' ' + path, async () => {
		const ctx = context(params, response);
		const [out] = await node.execute.call(ctx);
		assert.deepEqual(out, [{ json: expected, pairedItem: { item: 0 } }]);
		assert.equal(ctx.requests.length, 1);
		assert.equal(ctx.requests[0].method, method);
		assert.equal(ctx.requests[0].url, server + '/v2' + path);
		assert.deepEqual(ctx.requests[0].body, body);
	});
}

test('Occupied slots fail without cancelling posts, and continue on fail preserves the next item', async () => {
	const ctx = context({ ...slot, operation: 'delete' }, ({ url }) => {
		if (url.endsWith('/busy')) throw { response: { status: 422, data: { message: 'In use' } } };
	});
	ctx.continueOnFail = () => true;
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	ctx.getNodeParameter = (key, i) =>
		({ ...slot, operation: 'delete', slotId: i ? 'free' : 'busy' })[key];
	const [out] = await node.execute.call(ctx);
	assert.match(out[0].json.error, /upcoming posts/);
	assert.deepEqual(out[1], { json: { id: 'free', deleted: true }, pairedItem: { item: 1 } });
	assert.deepEqual(
		ctx.requests.map((r) => r.url),
		['busy', 'free'].map((id) => server + '/v2/schedules/slots/' + id),
	);
});

test('Scheduling horizon errors suggest an earlier time', async () => {
	const ctx = context({ ...post, operation: 'update', change: 'time', scheduledTime }, () => {
		throw { cause: { response: { data: { code: 20011, message: 'Outside schedule range' } } } };
	});
	await assert.rejects(node.execute.call(ctx), /earlier time/);
	assert.equal(ctx.requests.length, 1);
});

for (const [httpCode, hint] of [
	['401', /API key/],
	['403', /plan permissions/],
	['404', /schedule ID/],
	['429', /Wait before retrying/],
]) {
	test('Schedule errors provide guidance for HTTP ' + httpCode, async () => {
		const ctx = context({ ...post, operation: 'get' }, () => {
			throw Object.assign(new Error('Request failed'), { httpCode });
		});
		await assert.rejects(node.execute.call(ctx), hint);
		assert.equal(ctx.requests.length, 1);
	});
}

const instagram = {
	resource: 'post',
	operation: 'create',
	platform: 'instagram',
	accountId: { value: 'account' },
	postContentText: 'Blotato test',
	postContentMediaUrls: 'https://example.invalid/reel.mp4',
};

test('Trial Reel is optional and only offered on Instagram Create Post', () => {
	const options = node.description.properties.find(
		(field) =>
			field.name === 'options' &&
			field.displayOptions.show.resource.includes('post') &&
			field.displayOptions.show.operation.includes('create'),
	);
	const trial = options.options.find((field) => field.name === 'instagramTrialReel');
	assert.deepEqual(trial.displayOptions.show['/platform'], ['instagram']);
	assert.equal(trial.default, 'off');
	assert.deepEqual(
		trial.options.map(({ value }) => value),
		['off', 'MANUAL', 'SS_PERFORMANCE'],
	);
});

for (const strategy of ['MANUAL', 'SS_PERFORMANCE']) {
	test(
		'Instagram Trial Reel sends ' + strategy + ' and preserves scheduling and cover',
		async () => {
			const image = 'https://example.invalid/cover.jpg';
			const ctx = context(
				{
					...instagram,
					options: {
						instagramTrialReel: strategy,
						...(strategy === 'MANUAL' ? { instagramMediaType: 'reel' } : {}),
						instagramCoverImageUrl: image,
						scheduledTime,
					},
				},
				{ postSubmissionId: 'trial' },
			);
			const [[result]] = await node.execute.call(ctx);
			assert.deepEqual(result.json, { postSubmissionId: 'trial' });
			assert.equal(ctx.requests.length, 1);
			const [request] = ctx.requests;
			assert.equal(request.url, server + '/v2/posts');
			assert.equal(request.method, 'POST');
			assert.equal(request.body.scheduledTime, scheduledTime);
			assert.deepEqual(request.body.post.target, {
				targetType: 'instagram',
				mediaType: 'reel',
				coverImageUrl: image,
				trial: { graduationStrategy: strategy },
			});
		},
	);
}

for (const [name, options, expected] of [
	['omitted', {}, {}],
	['off', { instagramTrialReel: 'off' }, {}],
	['standard Reel', { instagramMediaType: 'reel' }, { mediaType: 'reel' }],
	['Story', { instagramMediaType: 'story', instagramTrialReel: 'off' }, { mediaType: 'story' }],
]) {
	test('Instagram keeps existing request for ' + name, async () => {
		const ctx = context({ ...instagram, options }, {});
		await node.execute.call(ctx);
		assert.deepEqual(ctx.requests[0].body.post.target, { targetType: 'instagram', ...expected });
	});
}

for (const [name, options, media, pattern] of [
	['Story', { instagramMediaType: 'story' }, instagram.postContentMediaUrls, /Story/],
	['image', {}, 'https://example.invalid/image.JPG?name=video.mp4', /one video/],
	['carousel', {}, ['https://example.invalid/a.mp4', 'https://example.invalid/b.mp4'], /one video/],
	['missing media', {}, '', /media|video/],
	['blank media expression', {}, ['  '], /one video/],
	[
		'unknown strategy',
		{ instagramTrialReel: 'AUTO' },
		instagram.postContentMediaUrls,
		/Manual.*Automatic/,
	],
]) {
	test('Trial Reel rejects ' + name + ' before sending a request', async () => {
		const ctx = context({
			...instagram,
			postContentMediaUrls: media,
			options: { instagramTrialReel: 'MANUAL', ...options },
		});
		await assert.rejects(node.execute.call(ctx), pattern);
		assert.equal(ctx.requests.length, 0);
	});
}

test('Trial Reel accepts a signed URL without a file extension', async () => {
	const ctx = context(
		{
			...instagram,
			postContentMediaUrls: 'https://example.invalid/file?poster=a.jpg',
			options: { instagramTrialReel: 'MANUAL' },
		},
		{},
	);
	await node.execute.call(ctx);
	assert.equal(ctx.requests[0].body.post.target.trial.graduationStrategy, 'MANUAL');
});

const facebook = {
	resource: 'post',
	operation: 'create',
	platform: 'facebook',
	accountId: { value: '123' },
	facebookPageId: { value: '456' },
	postContentText: 'Blotato test',
	options: { facebookMediaType: 'story' },
};

test('Facebook offers Story alongside Reel and the original Video value', () => {
	const options = node.description.properties.find(
		(field) => field.name === 'options' && field.displayOptions.show.resource.includes('post'),
	);
	const mediaType = options.options.find((field) => field.name === 'facebookMediaType');
	assert.deepEqual(mediaType.displayOptions.show['/platform'], ['facebook']);
	assert.equal(mediaType.default, 'reel');
	assert.deepEqual(mediaType.options.map((o) => o.value).sort(), ['reel', 'story', 'video']);
});

for (const [type, media, timing] of [
	['image', 'https://example.invalid/image.jpg', { scheduledTime }],
	['video', ['https://example.invalid/clip.mp4'], { useNextFreeSlot: true }],
]) {
	test('Facebook Story with one ' + type + ' keeps the Page and timing', async () => {
		const ctx = context(
			{
				...facebook,
				postContentMediaUrls: media,
				options: { ...facebook.options, scheduledTime: timing.scheduledTime },
				useNextFreeSlot: !!timing.useNextFreeSlot,
			},
			{ postSubmissionId: 'story' },
		);
		const [[{ json }]] = await node.execute.call(ctx);
		assert.equal(json.postSubmissionId, 'story');
		assert.equal(ctx.requests.length, 1);
		const [request] = ctx.requests;
		assert.equal(request.url, server + '/v2/posts');
		assert.equal(request.method, 'POST');
		assert.deepEqual(request.body, {
			post: {
				accountId: '123',
				content: {
					platform: 'facebook',
					text: facebook.postContentText,
					mediaUrls: [].concat(media),
				},
				target: { targetType: 'facebook', pageId: '456', mediaType: 'story' },
			},
			useNextFreeSlot: false,
			...timing,
		});
	});
}

for (const [name, media] of [
	['missing media', ''],
	['blank array value', ['  ']],
	['multiple URLs', 'https://example.invalid/a.png, https://example.invalid/b.png'],
	['multiple array items', ['https://example.invalid/a.mp4', 'https://example.invalid/b.mp4']],
	['invalid URL', 'https://'],
	['unsupported protocol', 'ftp://example.invalid/test.jpg'],
]) {
	test('Facebook Story rejects ' + name + ' before publishing', async () => {
		const ctx = context({ ...facebook, postContentMediaUrls: media });
		await assert.rejects(node.execute.call(ctx), /one image or video/);
		assert.equal(ctx.requests.length, 0);
	});
}

for (const mediaType of [undefined, 'video', 'reel']) {
	test('Facebook preserves ' + (mediaType ?? 'feed') + ' requests', async () => {
		const link = 'https://example.invalid';
		const ctx = context(
			{
				...facebook,
				postContentMediaUrls: mediaType ? link + '/v.mp4' : '',
				options: { facebookMediaType: mediaType, facebookLink: link },
			},
			{},
		);
		await node.execute.call(ctx);
		assert.deepEqual(ctx.requests[0].body.post.target, {
			targetType: 'facebook',
			pageId: '456',
			link,
			...(mediaType ? { mediaType } : {}),
		});
	});
}

const youtube = {
	resource: 'post',
	operation: 'create',
	platform: 'youtube',
	accountId: { value: '123' },
	postContentText: 'Blotato test',
	postContentMediaUrls: 'https://example.invalid/clip.mp4',
	postCreateYoutubeOptionTitle: 'Test video',
	postCreateYoutubeOptionPrivacyStatus: 'private',
	postCreateYoutubeOptionShouldNotifySubscribers: false,
	postCreateYoutubeOptionMadeForKids: false,
	postCreateYoutubeOptionContainsSyntheticMedia: true,
};
const thumbnailUrl = 'https://example.invalid/image?file=thumb.png';
const playlistIds = ['PL1', 'PL2', 'PL3', 'PL4', 'PL5'];

test('YouTube options only appear on YouTube and reload playlists for the selected channel', async () => {
	const { options } = node.description.properties.find(
		(field) => field.name === 'options' && field.displayOptions.show.resource.includes('post'),
	);
	const picker = options.find((field) => field.name === 'youtubePlaylistIds');
	const thumbnail = options.find((field) => field.name === 'youtubeThumbnailUrl');
	for (const field of [picker, thumbnail]) {
		assert.deepEqual(field.displayOptions.show['/platform'], ['youtube']);
	}
	assert.equal(picker.type, 'multiOptions');
	assert.deepEqual(picker.typeOptions.loadOptionsDependsOn, ['accountId.value']);
	const load = node.methods.loadOptions[picker.typeOptions.loadOptionsMethod];
	const params = { accountId: { value: '' } };
	const ctx = context(params, { items: [{ id: 'PL1', name: 'Tutorials' }] });
	assert.deepEqual(await load.call(ctx), []);
	assert.equal(ctx.requests.length, 0);
	for (const [id, account] of [
		['123', { value: '123' }],
		['456', '456'],
	]) {
		params.accountId = account;
		assert.deepEqual(await load.call(ctx), [{ name: 'Tutorials', value: 'PL1' }]);
		assert.deepEqual(ctx.requests.at(-1), {
			method: 'GET',
			url: server + '/v2/users/me/accounts/' + id + '/subaccounts',
			qs: { platform: 'youtube' },
		});
	}
});

test('YouTube distinguishes an empty playlist list from a lookup error', async () => {
	const load = node.methods.loadOptions.getYoutubePlaylists;
	assert.deepEqual(await load.call(context(youtube, { items: [] })), []);
	const ctx = context(youtube, () => {
		throw new Error('Reconnect the channel');
	});
	await assert.rejects(load.call(ctx), /Reconnect the channel/);
});

for (const [name, options, extra] of [
	['original', {}, {}],
	['empty', { youtubeThumbnailUrl: '  ', youtubePlaylistIds: [] }, {}],
	['thumbnail', { youtubeThumbnailUrl: ' ' + thumbnailUrl + ' ' }, { thumbnailUrl }],
	['one playlist', { youtubePlaylistIds: [' PL1 '] }, { playlistIds: ['PL1'] }],
	[
		'both',
		{ youtubeThumbnailUrl: thumbnailUrl, youtubePlaylistIds: playlistIds, scheduledTime },
		{ thumbnailUrl, playlistIds },
	],
]) {
	test('YouTube publishing with ' + name + ' options', async () => {
		const ctx = context({ ...youtube, options }, { postSubmissionId: 'test' });
		await node.execute.call(ctx);
		assert.equal(ctx.requests.length, 1);
		const { body } = ctx.requests[0];
		assert.equal(body.scheduledTime, options.scheduledTime);
		assert.deepEqual(body.post.target, {
			targetType: 'youtube',
			title: 'Test video',
			privacyStatus: 'private',
			shouldNotifySubscribers: false,
			isMadeForKids: false,
			containsSyntheticMedia: true,
			...extra,
		});
	});
}

for (const [name, options, message] of [
	['six playlists', { youtubePlaylistIds: [...playlistIds, 'PL6'] }, /five/],
	['blank ID', { youtubePlaylistIds: [' '] }, /playlist IDs/],
	['numeric ID', { youtubePlaylistIds: [123] }, /playlist IDs/],
	['comma-separated IDs', { youtubePlaylistIds: 'PL1,PL2' }, /playlist IDs/],
	['invalid URL', { youtubeThumbnailUrl: 'https://' }, /image URL/],
	['local file', { youtubeThumbnailUrl: 'file:///thumb.png' }, /image URL/],
	['non-string URL', { youtubeThumbnailUrl: [thumbnailUrl] }, /image URL/],
]) {
	test('YouTube rejects ' + name + ' before publishing', async () => {
		const ctx = context({ ...youtube, options });
		await assert.rejects(node.execute.call(ctx), message);
		assert.equal(ctx.requests.length, 0);
	});
}

const slack = {
	resource: 'post',
	operation: 'create',
	platform: 'slack',
	accountId: { value: '12345' },
	slackChannelId: { mode: 'list', value: 'C0123456789' },
	postContentText: 'Blotato test',
	postContentMediaUrls: '',
};

test('Slack lists connected channels for the selected workspace', async () => {
	const picker = node.description.properties.find((field) => field.name === 'slackChannelId');
	assert.equal(picker.required, true);
	assert.deepEqual(picker.displayOptions.show, {
		resource: ['post'],
		operation: ['create'],
		platform: ['slack'],
	});
	assert.deepEqual(picker.typeOptions.loadOptionsDependsOn, ['accountId.value']);
	assert.deepEqual(
		picker.modes.map((mode) => mode.name),
		['list', 'id'],
	);
	const load = node.methods.listSearch[picker.modes[0].typeOptions.searchListMethod];
	const params = { accountId: { value: '' } };
	const ctx = context(params, { items: [{ name: '#test', id: 'C0123456789' }] });
	assert.deepEqual(await load.call(ctx), { results: [] });
	assert.equal(ctx.requests.length, 0);
	for (const id of ['12345', '67890']) {
		params.accountId = { value: id };
		assert.deepEqual(await load.call(ctx), { results: [{ name: '#test', value: 'C0123456789' }] });
		assert.deepEqual(ctx.requests.at(-1), {
			method: 'GET',
			url: server + '/v2/users/me/accounts/' + id + '/subaccounts',
			qs: { platform: 'slack' },
		});
	}
	assert.deepEqual(await load.call(context(slack, { items: [] })), { results: [] });
});

for (const method of ['getAccounts', 'getSlackChannels']) {
	test('Slack surfaces ' + method + ' failures instead of returning an empty list', async () => {
		const ctx = context(slack, () => {
			throw new Error('Reconnect the Slack workspace');
		});
		await assert.rejects(node.methods.listSearch[method].call(ctx), { name: 'NodeApiError' });
	});
}

const slackImage = 'https://example.invalid/photo.jpg';
for (const [name, parameters, text, mediaUrls, channelId, timing] of [
	['text only', {}, slack.postContentText, [], 'C0123456789', {}],
	[
		'image only',
		{ postContentText: '', postContentMediaUrls: slackImage },
		'',
		[slackImage],
		'C0123456789',
		{},
	],
	[
		'scheduled',
		{ options: { scheduledTime }, slackChannelId: { mode: 'id', value: 'G0123456789' } },
		slack.postContentText,
		[],
		'G0123456789',
		{ scheduledTime },
	],
	[
		'next slot with text and images',
		{
			postContentMediaUrls: [slackImage, 'https://example.invalid/asset?name=clip.mp4'],
			useNextFreeSlot: true,
			slackChannelId: ' C0123456789 ',
		},
		slack.postContentText,
		[slackImage, 'https://example.invalid/asset?name=clip.mp4'],
		'C0123456789',
		{ useNextFreeSlot: true },
	],
]) {
	test('Slack post with ' + name, async () => {
		const ctx = context({ ...slack, ...parameters }, { postSubmissionId: 'test' });
		const [[{ json }]] = await node.execute.call(ctx);
		assert.equal(json.postSubmissionId, 'test');
		assert.equal(ctx.requests.length, 1);
		const [request] = ctx.requests;
		assert.equal(request.url, server + '/v2/posts');
		assert.equal(request.method, 'POST');
		assert.deepEqual(request.body, {
			post: {
				accountId: '12345',
				target: { targetType: 'slack', channelId },
				content: { text, platform: 'slack', mediaUrls },
			},
			useNextFreeSlot: false,
			...timing,
		});
	});
}

for (const [name, params, error] of [
	['missing channel', { slackChannelId: undefined }, /Slack channel/],
	['channel name', { slackChannelId: { value: '#general' } }, /Slack channel/],
	['direct message', { slackChannelId: 'D0123456789' }, /Slack channel/],
	[
		'blank post',
		{ postContentText: '   ', postContentMediaUrls: ' , ' },
		/text or at least one image/,
	],
	['invalid image URL', { postContentMediaUrls: 'ftp://example.invalid/img.png' }, /image URL/],
	[
		'video',
		{ postContentMediaUrls: [slackImage, 'https://example.invalid/clip.MP4?token=1'] },
		/Remove the video/,
	],
]) {
	test('Slack rejects ' + name + ' before publishing', async () => {
		const ctx = context({ ...slack, ...params });
		await assert.rejects(node.execute.call(ctx), error);
		assert.equal(ctx.requests.length, 0);
	});
}

const discordChannel = '1234567890123456789';
const forumChannel = '987654321098765432';
const discord = {
	resource: 'post',
	operation: 'create',
	platform: 'discord',
	accountId: { value: '123' },
	discordChannelId: { mode: 'list', value: discordChannel },
	postContentText: 'Blotato test',
	postContentMediaUrls: '',
};
const discordMedia = ['https://example.invalid/img.jpg', 'https://example.invalid/video.mp4'];
const discordResponse = ({ method }) =>
	method === 'GET'
		? {
				items: [
					{ id: discordChannel, kind: 'text' },
					{ id: forumChannel, kind: 'forum' },
				],
			}
		: { postSubmissionId: 'test' };

test('Discord picker uses connected channels and preserves string IDs', async () => {
	const picker = node.description.properties.find((field) => field.name === 'discordChannelId');
	assert.deepEqual(picker.displayOptions.show.platform, ['discord']);
	assert.deepEqual(picker.typeOptions.loadOptionsDependsOn, ['accountId.value']);
	assert.deepEqual(
		picker.modes.map((mode) => mode.name),
		['list', 'id'],
	);
	const load = node.methods.listSearch[picker.modes[0].typeOptions.searchListMethod];
	const params = { accountId: { value: '' } };
	const ctx = context(params, { items: [{ name: 'test', id: discordChannel }] });
	assert.deepEqual(await load.call(ctx), { results: [] });
	assert.equal(ctx.requests.length, 0);
	for (const id of ['123', '456']) {
		params.accountId = { value: id };
		assert.deepEqual(await load.call(ctx), { results: [{ name: 'test', value: discordChannel }] });
		assert.deepEqual(ctx.requests.at(-1), {
			method: 'GET',
			url: server + '/v2/users/me/accounts/' + id + '/subaccounts',
			qs: { platform: 'discord' },
		});
	}
});

test('Discord checks untitled channel types once per server for each execution', async () => {
	const ctx = context(discord, discordResponse);
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	await node.execute.call(ctx);
	assert.deepEqual(
		ctx.requests.map((r) => r.method),
		['GET', 'POST', 'POST'],
	);
	assert.equal(ctx.requests[0].url, server + '/v2/integrations/oauth2/discord/channels');
	assert.deepEqual(ctx.requests[0].qs, { accountId: '123' });
	assert.deepEqual(ctx.requests[1].body.post.target, {
		targetType: 'discord',
		channelId: discordChannel,
	});
});

test('Discord rejects a missing forum title before sending the first message', async () => {
	const ctx = context(
		{ ...discord, discordChannelId: forumChannel, discordTitle: ' ' },
		discordResponse,
	);
	await assert.rejects(node.execute.call(ctx), /Forum or Thread Title/);
	assert.deepEqual(
		ctx.requests.map((r) => r.method),
		['GET'],
	);
});

test('Discord scheduled forum accepts a media-only post and manual replies', async () => {
	const title = 'a'.repeat(100);
	const ctx = context(
		{
			...discord,
			discordChannelId: { mode: 'id', value: forumChannel },
			discordTitle: ' ' + title + ' ',
			postContentText: '',
			postContentMediaUrls: discordMedia.join(', '),
			options: { scheduledTime },
			threadInputMethod: 'manual',
			postContentAdditionalPosts: { posts: [{ text: 'Follow up', mediaUrls: discordMedia[0] }] },
		},
		discordResponse,
	);
	await node.execute.call(ctx);
	assert.equal(ctx.requests.length, 1);
	assert.equal(ctx.requests[0].url, server + '/v2/posts');
	assert.deepEqual(ctx.requests[0].body, {
		post: {
			accountId: '123',
			target: { targetType: 'discord', channelId: forumChannel, title },
			content: {
				text: '',
				platform: 'discord',
				mediaUrls: discordMedia,
				additionalPosts: [{ text: 'Follow up', mediaUrls: [discordMedia[0]] }],
			},
		},
		scheduledTime,
		useNextFreeSlot: false,
	});
});

test('Discord allows ten attachments per message and replies from data', async () => {
	const mediaUrls = Array(10).fill(discordMedia[0]);
	const replies = [
		{ text: '', mediaUrls },
		{ text: 'a'.repeat(2000), mediaUrls: [] },
	];
	const ctx = context(
		{
			...discord,
			postContentMediaUrls: mediaUrls,
			threadInputMethod: 'array',
			threadPostsArray: JSON.stringify(replies),
			useNextFreeSlot: true,
		},
		discordResponse,
	);
	await node.execute.call(ctx);
	const { body } = ctx.requests.at(-1);
	assert.equal(body.useNextFreeSlot, true);
	assert.deepEqual(body.post.content.additionalPosts, replies);
	assert.deepEqual(body.post.content.mediaUrls, mediaUrls);
});

for (const [label, overrides, error] of [
	['numeric ID passed as a number', { discordChannelId: Number(discordChannel) }, /channel/],
	['channel name', { discordChannelId: '#test' }, /channel/],
	['missing channel', { discordChannelId: '' }, /channel/],
	['long title', { discordTitle: 'a'.repeat(101) }, /100 characters/],
	['empty message', { postContentText: ' ' }, /needs text/],
	['long message', { postContentText: 'x'.repeat(2001) }, /2,000/],
	['too many files', { postContentMediaUrls: Array(11).fill(discordMedia[0]) }, /at most 10/],
	['bad media URL', { postContentMediaUrls: 'file:///private' }, /HTTP/],
	['malformed thread', { threadPostsArray: '{}' }, /array/],
	['null reply', { threadPostsArray: [null] }, /array/],
	['empty reply', { threadPostsArray: [{ text: ' ' }] }, /reply 1/],
	['invalid reply media', { threadPostsArray: [{ text: '', mediaUrls: [42] }] }, /reply 1/],
	['long reply', { threadPostsArray: [{ text: 'x'.repeat(2001) }] }, /reply 1/],
	[
		'too many reply files',
		{ threadPostsArray: [{ mediaUrls: Array(11).fill(discordMedia[0]) }] },
		/reply 1/,
	],
]) {
	test('Discord rejects ' + label + ' before publishing', async () => {
		const ctx = context(
			{ ...discord, threadInputMethod: 'array', threadPostsArray: [], ...overrides },
			discordResponse,
		);
		await assert.rejects(node.execute.call(ctx), error);
		assert.equal(ctx.requests.length, 0);
	});
}

test('Discord manual replies can be sent with media and no text field', async () => {
	const ctx = context(
		{
			...discord,
			postContentAdditionalPosts: { posts: [{ mediaUrls: discordMedia[1] }] },
		},
		discordResponse,
	);
	await node.execute.call(ctx);
	assert.deepEqual(ctx.requests.at(-1).body.post.content.additionalPosts, [
		{ text: '', mediaUrls: [discordMedia[1]] },
	]);
});

test('Discord reports channel discovery errors without sending the message', async () => {
	const ctx = context(discord, () => {
		throw new Error('Could not check the forum type');
	});
	await assert.rejects(node.execute.call(ctx), { name: 'NodeApiError' });
	assert.deepEqual(
		ctx.requests.map((r) => r.method),
		['GET'],
	);
});

for (const platform of ['threads', 'twitter', 'bluesky']) {
	test(platform + ' keeps the original thread behavior', async () => {
		const ctx = context(
			{
				...discord,
				platform,
				postContentAdditionalPosts: { posts: [{ text: 'Follow up', mediaUrls: '' }] },
			},
			{},
		);
		await node.execute.call(ctx);
		assert.equal(ctx.requests.length, 1);
		assert.deepEqual(ctx.requests[0].body.post.target, { targetType: platform });
		assert.deepEqual(ctx.requests[0].body.post.content.additionalPosts, [
			{ text: 'Follow up', mediaUrls: [] },
		]);
	});
}

const locationId = 'accounts/106324567890123456789/locations/1234567890123456789';
const googlePost = {
	resource: 'post',
	operation: 'create',
	platform: 'googlebusiness',
	accountId: { mode: 'list', value: '123' },
	googleLocationId: { mode: 'list', value: locationId },
	postContentText: 'Open house',
	postContentMediaUrls: '',
};
const googleEvent = {
	googleTopicType: 'EVENT',
	googleTitle: 'Open house',
	googleStartDate: '2028-02-29',
	googleStartTime: '23:00',
	googleEndDate: '2028-03-01',
	googleEndTime: '01:00',
};
const eventWindow = {
	title: 'Open house',
	startDate: '2028-02-29',
	startTime: '23:00',
	endDate: '2028-03-01',
	endTime: '01:00',
};
const googleTarget = { targetType: 'googlebusiness', locationId };
const googleLink = 'https://example.invalid/book';

test('Google location picker reloads full location paths for the selected account', async () => {
	const picker = node.description.properties.find((p) => p.name === 'googleLocationId');
	assert.deepEqual(picker.typeOptions.loadOptionsDependsOn, ['accountId.value']);
	assert.deepEqual(
		picker.modes.map((mode) => mode.name),
		['list', 'id'],
	);
	const load = node.methods.listSearch[picker.modes[0].typeOptions.searchListMethod];
	const params = { accountId: { value: '' } };
	const ctx = context(params, ({ url }) => ({
		items: url.endsWith('/123/subaccounts') ? [{ name: 'Downtown', id: locationId }] : [],
	}));
	assert.deepEqual(await load.call(ctx), { results: [] });
	assert.equal(ctx.requests.length, 0);
	params.accountId = { value: '123' };
	assert.deepEqual(await load.call(ctx), { results: [{ name: 'Downtown', value: locationId }] });
	params.accountId = '456';
	assert.deepEqual(await load.call(ctx), { results: [] });
	assert.deepEqual(
		ctx.requests,
		['123', '456'].map((id) => ({
			method: 'GET',
			url: server + '/v2/users/me/accounts/' + id + '/subaccounts',
			qs: { platform: 'googlebusiness' },
		})),
	);
});

test('Google defaults to Update and omits stale event and offer fields', async () => {
	const ctx = context(
		{
			...googlePost,
			googleTitle: 'Old event',
			postContentText: 'a'.repeat(1500),
			options: { googleCouponCode: 'OLD' },
		},
		{},
	);
	await node.execute.call(ctx);
	assert.equal(ctx.requests.length, 1);
	assert.equal(ctx.requests[0].url, server + '/v2/posts');
	assert.deepEqual(ctx.requests[0].body.post.target, { ...googleTarget, topicType: 'STANDARD' });
});

for (const actionType of ['BOOK', 'SHOP', 'LEARN_MORE', 'ORDER', 'SIGN_UP', 'CALL']) {
	test('Google event keeps business time and resolves ' + actionType + ' in n8n', async () => {
		const { NodeHelpers } = require('n8n-workflow');
		const scheduledTime = '2028-01-02T10:00:00+08:00';
		const params = {
			...googlePost,
			...googleEvent,
			postContentMediaUrls: 'https://example.invalid/w_500,h_500/photo.jpg?size=500',
			options: { googleButton: { action: { actionType, url: googleLink } }, scheduledTime },
		};
		const resolved = NodeHelpers.getNodeParameters(
			node.description.properties,
			params,
			true,
			false,
			{ typeVersion: 2 },
		);
		const ctx = context(resolved, {});
		await node.execute.call(ctx);
		assert.deepEqual(ctx.requests[0].body, {
			post: {
				accountId: '123',
				content: {
					text: 'Open house',
					mediaUrls: [params.postContentMediaUrls],
					platform: 'googlebusiness',
				},
				target: {
					...googleTarget,
					topicType: 'EVENT',
					event: eventWindow,
					callToAction: { actionType, ...(actionType !== 'CALL' && { url: googleLink }) },
				},
			},
			scheduledTime,
			useNextFreeSlot: false,
		});
	});
}

test('Google offers accept full IDs, omit stale buttons and keep optional details separate', async () => {
	for (const details of [true, false]) {
		const ctx = context(
			{
				...googlePost,
				...googleEvent,
				googleTopicType: 'OFFER',
				googleLocationId: locationId,
				useNextFreeSlot: true,
				options: {
					googleButton: { action: { actionType: 'BOOK' } },
					googleCouponCode: details ? ' SAVE ' : ' ',
					...(details && { googleRedeemOnlineUrl: googleLink, googleTermsConditions: 'In store' }),
				},
			},
			{},
		);
		await node.execute.call(ctx);
		assert.equal(ctx.requests[0].body.useNextFreeSlot, true);
		assert.deepEqual(ctx.requests[0].body.post.target, {
			...googleTarget,
			topicType: 'OFFER',
			event: eventWindow,
			...(details && {
				offer: { couponCode: 'SAVE', redeemOnlineUrl: googleLink, termsConditions: 'In store' },
			}),
		});
	}
});

for (const [label, params, error] of [
	['partial ID', { googleLocationId: 'locations/456' }, /location/],
	['empty location', { googleLocationId: { value: '' } }, /location/],
	['missing text', { postContentText: ' ' }, /text/],
	['long text', { postContentText: 'a'.repeat(1501) }, /1,500/],
	[
		'multiple images',
		{ postContentMediaUrls: ['https://a.invalid/a.jpg', 'https://a.invalid/b.png'] },
		/one image/,
	],
	['invalid URL', { postContentMediaUrls: 'bad-url' }, /Image URL/],
	[
		'comma-separated images',
		{ postContentMediaUrls: 'https://example.invalid/a.jpg, https://example.invalid/b.jpg' },
		/one image/,
	],
	['video', { postContentMediaUrls: 'https://example.invalid/vid.MP4?x=1' }, /JPEG/],
	['unknown topic', { googleTopicType: 'NEWS' }, /Update/],
	['missing offer title', { ...googleEvent, googleTopicType: 'OFFER', googleTitle: '' }, /title/],
	['impossible date', { ...googleEvent, googleStartDate: '2027-02-29' }, /YYYY-MM-DD/],
	['non-local time', { ...googleEvent, googleEndTime: '10:00Z' }, /HH:mm/],
	['invalid hour', { ...googleEvent, googleStartTime: '24:00' }, /HH:mm/],
	[
		'same start and end',
		{ ...googleEvent, googleEndDate: '2028-02-29', googleEndTime: '23:00' },
		/end after/,
	],
	['end before start', { ...googleEvent, googleEndDate: '2028-02-29' }, /end after/],
	['missing link', { options: { googleButton: { action: { actionType: 'BOOK' } } } }, /Button URL/],
	['unknown button', { options: { googleButton: { action: { actionType: 'BAD' } } } }, /button/],
	[
		'invalid redemption link',
		{
			...googleEvent,
			googleTopicType: 'OFFER',
			options: { googleRedeemOnlineUrl: 'ftp://example.invalid' },
		},
		/Redemption URL/,
	],
]) {
	test('Google Business Profile rejects ' + label + ' before publishing', async () => {
		const ctx = context({ ...googlePost, ...params }, {});
		await assert.rejects(node.execute.call(ctx), error);
		assert.equal(ctx.requests.length, 0);
	});
}

const telegram = {
	resource: 'post',
	operation: 'create',
	platform: 'telegram',
	accountId: { mode: 'list', value: '123' },
	postContentText: 'Hello',
	postContentMediaUrls: '',
};
const telegramMedia = [
	'https://example.invalid/w_400,h_400/image.jpg',
	'https://example.invalid/video.mp4',
];

test('Telegram channels and groups are accounts with no subaccount lookup', async () => {
	const ctx = context(telegram, {
		items: [
			{ id: '123', fullname: 'Example channel' },
			{ id: '456', username: 'Example group' },
		],
	});
	const result = await node.methods.listSearch.getAccounts.call(ctx);
	assert.deepEqual(
		result.results.map(({ name, value }) => [name, value]),
		[
			['Example channel', '123'],
			['Example group', '456'],
		],
	);
	assert.deepEqual(ctx.requests, [
		{ method: 'GET', url: server + '/v2/users/me/accounts', qs: { platform: 'telegram' } },
	]);
});

test('Telegram reports account lookup errors', async () => {
	const ctx = context(telegram, () => {
		throw new Error('Failed to list accounts');
	});
	await assert.rejects(node.methods.listSearch.getAccounts.call(ctx), { name: 'NodeApiError' });
});

test('Telegram defaults send only the account and target type, with no stale platform options', async () => {
	const text = 'a'.repeat(4096);
	const ctx = context(
		{ ...telegram, postContentText: text, options: { googleCouponCode: 'OLD' } },
		{ postSubmissionId: 'test' },
	);
	const result = await node.execute.call(ctx);
	assert.equal(ctx.requests.length, 1);
	assert.equal(ctx.requests[0].url, server + '/v2/posts');
	assert.equal(ctx.requests[0].method, 'POST');
	assert.deepEqual(ctx.requests[0].body, {
		post: {
			accountId: '123',
			target: { targetType: 'telegram' },
			content: { platform: 'telegram', text, mediaUrls: [] },
		},
		useNextFreeSlot: false,
	});
	assert.equal(result[0][0].json.postSubmissionId, 'test');
});

for (const [parseMode, text] of [
	['HTML', '<b>Update</b>'],
	['Markdown', '*Update*'],
	['MarkdownV2', '||Update||\\!'],
]) {
	test('Telegram preserves ' + parseMode + ' and explicit delivery options in n8n', async () => {
		const { NodeHelpers } = require('n8n-workflow');
		const scheduledTime = '2030-01-02T15:00:00+08:00';
		const params = {
			...telegram,
			postContentText: text,
			options: {
				telegramParseMode: parseMode,
				telegramDisableNotification: true,
				telegramProtectContent: false,
				telegramDisableLinkPreview: true,
				scheduledTime,
			},
		};
		const resolved = NodeHelpers.getNodeParameters(
			node.description.properties,
			params,
			true,
			false,
			{ typeVersion: 2 },
		);
		const ctx = context(resolved, {});
		await node.execute.call(ctx);
		const { body } = ctx.requests[0];
		assert.deepEqual(body.post.target, {
			targetType: 'telegram',
			parseMode,
			disableNotification: true,
			protectContent: false,
			disableLinkPreview: true,
		});
		assert.equal(body.post.content.text, text);
		assert.equal(body.scheduledTime, scheduledTime);
	});
}

test('Telegram accepts 20 files and checks manual media-only replies separately', async () => {
	const album = Array.from({ length: 20 }, (_, i) => 'https://example.invalid/' + i + '.jpg');
	const ctx = context(
		{
			...telegram,
			postContentText: 'a'.repeat(1024),
			postContentMediaUrls: album,
			postContentAdditionalPosts: {
				posts: [{ mediaUrls: telegramMedia.join(', ') }, { text: 'b'.repeat(4096) }],
			},
			useNextFreeSlot: true,
		},
		{},
	);
	await node.execute.call(ctx);
	assert.equal(ctx.requests.length, 1);
	const { body } = ctx.requests[0];
	assert.deepEqual(body.post.content.mediaUrls, album);
	assert.deepEqual(body.post.content.additionalPosts, [
		{ text: '', mediaUrls: telegramMedia },
		{ text: 'b'.repeat(4096), mediaUrls: [] },
	]);
	assert.equal(body.useNextFreeSlot, true);
});

for (const asJSON of [false, true]) {
	test(
		'Telegram accepts a media-only post and replies from ' + (asJSON ? 'JSON' : 'an expression'),
		async () => {
			const replies = [
				{ mediaUrls: telegramMedia },
				{ text: 'Reply', mediaUrls: telegramMedia.join(', ') },
			];
			const ctx = context(
				{
					...telegram,
					postContentText: '',
					postContentMediaUrls: telegramMedia.join(','),
					threadInputMethod: 'array',
					threadPostsArray: asJSON ? JSON.stringify(replies) : replies,
				},
				{},
			);
			await node.execute.call(ctx);
			assert.deepEqual(ctx.requests[0].body.post.content, {
				platform: 'telegram',
				text: '',
				mediaUrls: telegramMedia,
				additionalPosts: [
					{ text: '', mediaUrls: telegramMedia },
					{ text: 'Reply', mediaUrls: telegramMedia },
				],
			});
		},
	);
}

for (const [label, params, error] of [
	['empty message', { postContentText: ' ' }, /needs text/],
	['overlong text', { postContentText: 'a'.repeat(4097) }, /4,096/],
	[
		'overlong caption',
		{ postContentText: 'a'.repeat(1025), postContentMediaUrls: telegramMedia },
		/1,024/,
	],
	['oversized album', { postContentMediaUrls: Array(21).fill(telegramMedia[0]) }, /at most 20/],
	['invalid attachment', { postContentMediaUrls: 'file:///photo.jpg' }, /HTTP/],
	['invalid media array', { postContentMediaUrls: [telegramMedia[0], 42] }, /HTTP/],
	['unsupported format', { options: { telegramParseMode: 'Plain' } }, /MarkdownV2/],
	['non-boolean flag', { options: { telegramProtectContent: 'false' } }, /true or false/],
	['invalid JSON', { threadPostsArray: '[' }, /JSON array/],
	['malformed replies', { threadPostsArray: [null] }, /array of Telegram/],
	['missing reply content', { threadPostsArray: [{ text: ' ' }] }, /reply 1/],
	[
		'oversized reply',
		{ threadPostsArray: [{ text: 'OK' }, { text: 'x'.repeat(1025), mediaUrls: telegramMedia }] },
		/reply 2.*1,024/,
	],
	['invalid reply URL', { threadPostsArray: [{ mediaUrls: ['bad'] }] }, /reply 1.*HTTP/],
	[
		'oversized reply album',
		{ threadPostsArray: [{ mediaUrls: Array(21).fill(telegramMedia[0]) }] },
		/reply 1.*20/,
	],
]) {
	test('Telegram rejects ' + label + ' before sending the first post', async () => {
		const ctx = context(
			{ ...telegram, threadInputMethod: 'array', threadPostsArray: [], ...params },
			{},
		);
		await assert.rejects(node.execute.call(ctx), error);
		assert.equal(ctx.requests.length, 0);
	});
}

const historyList = { resource: 'post', operation: 'getAll' };
const publishedList = { resource: 'publishedPost', operation: 'getAll' };
const detail = {
	resource: 'publishedPost',
	operation: 'get',
	publishedPostId: { mode: 'id', value: '42' },
};

test('Post Get Status keeps the saved operation, submission ID and response', async () => {
	const op = node.description.properties.find(
		(p) => p.name === 'operation' && p.displayOptions.show.resource.includes('post'),
	);
	assert.equal(op.options.find((o) => o.value === 'get').name, 'Get Status');
	const response = {
		postSubmissionId: 'submission',
		status: 'published',
		postUrl: 'https://example.invalid',
	};
	const ctx = context(
		{ resource: 'post', operation: 'get', postSubmissionId: 'submission' },
		response,
	);
	assert.deepEqual(await node.execute.call(ctx), [[{ json: response, pairedItem: { item: 0 } }]]);
	assert.equal(ctx.requests[0].url, server + '/v2/posts/submission');
});

test('Post history repeats filters across cursors and respects the remaining limit', async () => {
	const filters = {
		since: '2026-12-01T09:00:00+08:00',
		until: '2027-01-01T00:00:00Z',
		platform: ['discord', 'slack'],
		status: ['published', 'failed'],
		source: 'all',
	};
	const rows = [
		{ id: '1', account: null, state: { type: 'published', analytics: null } },
		{ id: '2', state: { type: 'failed', errorMessage: 'failed' } },
	];
	const ctx = context({ ...historyList, limit: 2, postFilters: filters }, ({ qs }) =>
		qs.cursor ? { items: rows.slice(1), cursor: 'unused' } : { items: [rows[0]], cursor: 'aa+/=' },
	);
	assert.deepEqual(await node.execute.call(ctx), [
		rows.map((json) => ({ json, pairedItem: { item: 0 } })),
	]);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[
			{ ...filters, limit: 2 },
			{ ...filters, limit: 1, cursor: 'aa+/=' },
		],
	);
	for (const req of ctx.requests) {
		assert.equal(req.url, server + '/v2/posts');
		assert.equal(req.arrayFormat, 'repeat');
		assert.equal(req.method, 'GET');
	}
});

test('Post history Return All stops after the final cursor and omits empty filters', async () => {
	const ctx = context(
		{
			...historyList,
			returnAll: true,
			limit: 1,
			postFilters: { platform: [], status: [], source: '', since: '', query: 'stale' },
		},
		({ qs }) => (qs.cursor ? { items: [{ id: '2' }] } : { items: [{ id: '1' }], cursor: 'page2' }),
	);
	const [items] = await node.execute.call(ctx);
	assert.deepEqual(
		items.map((i) => i.json.id),
		['1', '2'],
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[{ limit: 250 }, { limit: 250, cursor: 'page2' }],
	);
});
test('Post history rejects a repeated cursor', async () => {
	const ctx = context(
		{ ...historyList, returnAll: true },
		{ items: [{ id: '1' }], cursor: 'same' },
	);
	await assert.rejects(node.execute.call(ctx), /repeated post cursor/);
	assert.equal(ctx.requests.length, 2);
});

test('Published search follows actual offsets, preserves metrics and respects count', async () => {
	const filters = { platform: 'discord', query: 'QA', sortBy: 'oldest', accountId: '123' };
	const rows = [
		{ id: '1', latestMetrics: null },
		{ id: '2', metricsHistory: [{ likes: 5 }] },
		{ id: '3' },
	];
	const ctx = context(
		{
			...publishedList,
			returnAll: true,
			publishedFilters: { ...filters, query: ' QA ', status: ['scheduled'] },
		},
		({ qs }) => ({ items: rows.slice(qs.offset, qs.offset + 2), count: 3 }),
	);
	const [items] = await node.execute.call(ctx);
	assert.deepEqual(
		items.map((i) => i.json),
		rows,
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[0, 2].map((offset) => ({ ...filters, offset, limit: 100 })),
	);
	assert(ctx.requests.every((r) => r.method === 'GET' && r.url === server + '/v2/published-posts'));
});
test('Published search pages past 100 and stops at a partial requested page', async () => {
	const ctx = context({ ...publishedList, limit: 101 }, ({ qs }) => ({
		items: Array.from({ length: qs.limit }, (_, i) => ({ id: String(qs.offset + i) })),
		count: 250,
	}));
	const [items] = await node.execute.call(ctx);
	assert.equal(items.length, 101);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[
			{ limit: 100, offset: 0 },
			{ limit: 1, offset: 100 },
		],
	);
});

for (const list of [historyList, publishedList]) {
	test(list.resource + ' Get Many returns zero items on an empty page', async () => {
		const ctx = context(list, { items: [], count: 20 });
		assert.deepEqual(await node.execute.call(ctx), [[]]);
		assert.equal(ctx.requests.length, 1);
		assert.equal(ctx.requests[0].qs.limit, 50);
	});
}
test('Published post picker searches by text and pages by offset', async () => {
	const ctx = context({}, ({ qs }) => ({
		items: [
			{
				id: String(42 + qs.offset),
				platform: 'discord',
				content: 'QA\nmessage',
				createdAt: '2026-12-31T00:00:00Z',
			},
		],
		count: 2,
	}));
	const list = node.methods.listSearch.getPublishedPosts;
	const first = await list.call(ctx, ' QA ');
	assert.equal(first.results[0].value, '42');
	assert.match(first.results[0].name, /QA message/);
	assert.equal(first.paginationToken, '1');
	const second = await list.call(ctx, 'QA', first.paginationToken);
	assert.equal(second.paginationToken, undefined);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[0, 1].map((offset) => ({ query: 'QA', offset, limit: 20 })),
	);
});
test('Published Get unwraps the post and preserves rawPost for direct IDs, expressions and the picker', async () => {
	for (const input of ['42', { mode: 'list', value: '42' }, { mode: 'id', value: '42' }]) {
		const publishedPost = {
			id: '42',
			rawPost: typeof input === 'string' ? null : { post: { content: { text: 'test' } } },
		};
		const ctx = context({ ...detail, publishedPostId: input }, { publishedPost });
		assert.deepEqual(await node.execute.call(ctx), [
			[{ json: publishedPost, pairedItem: { item: 0 } }],
		]);
		assert.equal(ctx.requests[0].url, server + '/v2/published-posts/42');
	}
});
test('Published Get pairs each item and continues on a missing published ID', async () => {
	const ctx = context(detail, ({ url }) => {
		if (url.endsWith('/missing'))
			throw { response: { status: 404, data: { message: 'Missing post' } } };
		return { publishedPost: { id: '42' } };
	});
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	ctx.continueOnFail = () => true;
	ctx.getNodeParameter = (key, index) =>
		key === 'publishedPostId' ? (index ? '42' : 'missing') : detail[key];
	const [items] = await node.execute.call(ctx);
	assert.match(items[0].json.error, /Get Status/);
	assert.deepEqual(items[1], { json: { id: '42' }, pairedItem: { item: 1 } });
});
for (const [params, pattern] of [
	[{ ...historyList, limit: 0 }, /Limit/],
	[{ ...publishedList, limit: 1.5 }, /Limit/],
	[{ ...historyList, postFilters: { since: '2026-12-31', until: '2026-12-28' } }, /Since/],
	[{ ...historyList, postFilters: { until: 'invalid' } }, /Since/],
	[{ ...detail, publishedPostId: ' ' }, /published post ID/],
	[{ ...detail, publishedPostId: '..' }, /published post ID/],
]) {
	test('Post read validates ' + JSON.stringify(params) + ' before requesting', async () => {
		const ctx = context(params, {});
		await assert.rejects(node.execute.call(ctx), pattern);
		assert.equal(ctx.requests.length, 0);
	});
}

const uploadLinks = {
	presignedUrl: 'https://storage.invalid/upload?token=only-for-transfer',
	publicUrl: 'https://storage.invalid/public/image.png',
};
const sampleBytes = Buffer.from([0, 1, 2, 250, 255]);

function uploadContext(parameters = {}, binary = {}, response = uploadLinks) {
	const ctx = context({ resource: 'media', operation: 'uploadFile', ...parameters }, response);
	ctx.transfers = [];
	ctx.helpers.assertBinaryData = () => ({
		fileName: 'image.png',
		mimeType: 'image/png',
		...binary,
	});
	ctx.helpers.getBinaryDataBuffer = async () => sampleBytes;
	ctx.helpers.httpRequest = async (options) => {
		ctx.transfers.push(options);
		return { ok: true };
	};
	return ctx;
}

test('Direct upload sends only the filename to Blotato and raw bytes to storage', async () => {
	const ctx = uploadContext();
	const result = await node.execute.call(ctx);
	assert.deepEqual(ctx.requests, [
		{
			method: 'POST',
			url: server + '/v2/media/uploads',
			body: { filename: 'image.png' },
			json: true,
			disableFollowRedirect: true,
		},
	]);
	assert.deepEqual(ctx.transfers, [
		{
			method: 'PUT',
			url: uploadLinks.presignedUrl,
			body: sampleBytes,
			headers: { 'Content-Type': 'image/png', 'Content-Length': sampleBytes.length },
			disableFollowRedirect: true,
		},
	]);
	assert.deepEqual(result, [[{ json: { url: uploadLinks.publicUrl }, pairedItem: { item: 0 } }]]);
});

test('Direct upload supports a named binary field, file name override and MIME fallback', async () => {
	const ctx = uploadContext({
		binaryPropertyName: 'clip',
		uploadOptions: { fileName: ' video.MP4 ' },
	});
	ctx.helpers.assertBinaryData = (i, field) => {
		assert.equal(field, 'clip');
		return { mimeType: 'application/octet-stream' };
	};
	await node.execute.call(ctx);
	assert.deepEqual(ctx.requests[0].body, { filename: 'video.MP4' });
	assert.equal(ctx.transfers[0].headers['Content-Type'], 'video/mp4');
});

test('Direct upload streams a stored file over 15 MB without buffering', async () => {
	const { Readable } = require('node:stream');
	const ctx = uploadContext({}, { id: 'stored', fileName: '', mimeType: '' });
	const size = 16 * 1024 * 1024;
	const stream = Readable.from([Buffer.alloc(size)]);
	ctx.helpers.getBinaryDataBuffer = async () => assert.fail('Unexpected buffer');
	ctx.helpers.getBinaryMetadata = async (id) => {
		assert.equal(id, 'stored');
		return { fileName: 'video.mp4', mimeType: 'video/mp4', fileSize: size };
	};
	ctx.helpers.getBinaryStream = async (id) => {
		assert.equal(id, 'stored');
		return stream;
	};
	ctx.helpers.httpRequest = async ({ body, headers }) => {
		assert.equal(body, stream);
		assert.equal(headers['Content-Length'], size);
		let n = 0;
		for await (const chunk of body) n += chunk.length;
		assert.equal(n, size);
	};
	await node.execute.call(ctx);
	assert(stream.destroyed);
});

test('Direct upload uses the binary input on an agent rather than tool arguments', async () => {
	const ctx = uploadContext();
	const item = {
		binary: {
			data: { fileName: 'sample.png', mimeType: 'image/png', data: sampleBytes.toString('base64') },
		},
	};
	ctx.getNode = () => ({ name: 'Direct', type: 'blotatoTool' });
	ctx.getWorkflowDataProxy = () => ({ $input: { item, all: () => [item] } });
	await node.execute.call(ctx);
	assert.deepEqual(ctx.transfers[0].body, sampleBytes);
	assert.equal(ctx.requests[0].body.filename, 'sample.png');
	ctx.getWorkflowDataProxy = () => ({ $input: { item, all: () => [item, item] } });
	await assert.rejects(node.execute.call(ctx), /one item/);
	ctx.getWorkflowDataProxy = () => ({ $input: { item: {}, all: () => [{}] } });
	await assert.rejects(node.execute.call(ctx), /Connect a file/);
	assert.equal(ctx.requests.length, 1);
});

for (const [label, params, binary, expected] of [
	['blank field', { binaryPropertyName: ' ' }, {}, /Binary Field/],
	['missing name', {}, { fileName: undefined }, /File Name/],
	['missing extension', {}, { fileName: 'clip' }, /extension/],
	['file path', { uploadOptions: { fileName: 'folder/file.png' } }, {}, /File Name/],
	['invalid type', {}, { mimeType: 'text/html' }, /MIME/],
	['empty file', {}, { id: 'empty' }, /non-empty/],
]) {
	test('Direct upload rejects ' + label + ' before signing', async () => {
		const ctx = uploadContext(params, binary);
		ctx.helpers.getBinaryMetadata = async () => ({ fileSize: 0 });
		await assert.rejects(node.execute.call(ctx), expected);
		assert.equal(ctx.requests.length, 0);
		assert.equal(ctx.transfers.length, 0);
	});
}

for (const [label, links] of [
	['missing link', { presignedUrl: undefined }],
	['insecure link', { presignedUrl: 'http://storage.invalid/file' }],
	['signed public URL', { publicUrl: uploadLinks.publicUrl + '?token=private' }],
	['identical links', { presignedUrl: uploadLinks.publicUrl }],
]) {
	test('Direct upload rejects ' + label + ' without sending file bytes', async () => {
		const ctx = uploadContext({}, {}, { ...uploadLinks, ...links });
		await assert.rejects(node.execute.call(ctx), /valid upload/);
		assert.equal(ctx.transfers.length, 0);
	});
}

test('Failed signing stops the upload without leaking request information', async () => {
	const ctx = uploadContext({}, {}, () => {
		throw Object.assign(new Error('sensitive'), { statusCode: 403 });
	});
	await assert.rejects(
		node.execute.call(ctx),
		(error) => /permissions/.test(error.message) && !error.message.includes('sensitive'),
	);
	assert.equal(ctx.transfers.length, 0);
});

test('Failed storage requests never expose the token or return a successful public URL', async () => {
	const ctx = uploadContext();
	ctx.helpers.httpRequest = async () => {
		throw Object.assign(new Error(uploadLinks.presignedUrl), { response: { status: 403 } });
	};
	await assert.rejects(
		node.execute.call(ctx),
		(e) =>
			/File transfer failed/.test(e.message) && !JSON.stringify(e).includes('only-for-transfer'),
	);
	ctx.continueOnFail = () => true;
	const [[result]] = await node.execute.call(ctx);
	assert.match(result.json.error, /fresh upload link/);
	assert(!JSON.stringify(result).includes('only-for-transfer'));
	assert(!result.json.url);
});

test('Legacy binary Upload preserves its payload, response and 15 MB limit', async () => {
	const response = { url: uploadLinks.publicUrl, id: 'media-1' };
	const ctx = uploadContext(
		{ operation: 'upload', useBinaryData: true, binaryPropertyName: 'data' },
		{},
		response,
	);
	const [[result]] = await node.execute.call(ctx);
	assert.deepEqual(result.json, response);
	assert.equal(ctx.requests[0].url, server + '/v2/media');
	assert.deepEqual(ctx.requests[0].body, {
		url: 'data:image/png;base64,' + sampleBytes.toString('base64'),
	});
	ctx.helpers.getBinaryDataBuffer = async () => Buffer.alloc(15 * 1024 * 1024 + 1);
	await assert.rejects(node.execute.call(ctx), /Presigned Upload/);
	assert.equal(ctx.requests.length, 1);
	assert.equal(ctx.transfers.length, 0);
});

const boardList = { resource: 'pinterestBoard', operation: 'getAll', accountId: { value: '123' } };
const usageRead = { resource: 'user', operation: 'getUsage' };
const boards = [
	{ id: '1234567890123456789', name: 'Summer' },
	{ id: '1234567890123456790', name: 'Winter' },
];

test('Pinterest board account picker always requests Pinterest accounts', async () => {
	const ctx = context(
		{ ...boardList, platform: 'discord' },
		{
			items: [{ fullname: 'Example', id: '123' }],
		},
	);
	const { results } = await node.methods.listSearch.getAccounts.call(ctx);
	assert.equal(results[0].value, '123');
	assert.deepEqual(ctx.requests[0].qs, { platform: 'pinterest' });
});

test('Pinterest boards emit one item per board and preserve paired input indices', async () => {
	const ctx = context(boardList, ({ qs }) => ({ items: qs.accountId === '123' ? [] : boards }));
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	ctx.getNodeParameter = (key, i) => (key === 'accountId' && i ? '456' : boardList[key]);
	const [results] = await node.execute.call(ctx);
	assert.deepEqual(
		results,
		boards.map((json) => ({ json, pairedItem: { item: 1 } })),
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[{ accountId: '123' }, { accountId: '456' }],
	);
	for (const request of ctx.requests) {
		assert.equal(request.method, 'GET');
		assert.equal(request.url, server + '/v2/social/pinterest/boards');
	}
});

test('Pinterest board picker waits for an account and searches the selected account by name or ID', async () => {
	const field = node.description.properties.find((p) => p.name === 'pinterestBoardId');
	assert.deepEqual(field.typeOptions.loadOptionsDependsOn, ['accountId.value']);
	assert.deepEqual(
		field.modes.map((m) => m.name),
		['list', 'id'],
	);
	const search = node.methods.listSearch[field.modes[0].typeOptions.searchListMethod];
	const params = {};
	const ctx = context(params, ({ qs }) => ({ items: qs.accountId === '123' ? boards : [] }));
	assert.deepEqual(await search.call(ctx), { results: [] });
	assert.equal(ctx.requests.length, 0);
	params.accountId = { value: '123' };
	for (const query of [' WIN ', '6790']) {
		assert.deepEqual((await search.call(ctx, query)).results, [
			{ name: 'Winter', value: boards[1].id },
		]);
	}
	params.accountId = '456';
	assert.deepEqual(await search.call(ctx), { results: [] });
	assert.equal(ctx.requests.at(-1).qs.accountId, '456');
});

for (const mode of ['list', 'id', 'expression']) {
	test('Pinterest post preserves board ID with ' + mode, async () => {
		const value = boards[0].id;
		const ctx = context(
			{
				resource: 'post',
				operation: 'create',
				platform: 'pinterest',
				accountId: { value: '123' },
				postContentText: 'Test Pin',
				postContentMediaUrls: 'https://example.invalid/image.png',
				pinterestBoardId: mode === 'expression' ? value : { __rl: true, mode, value },
			},
			{ postSubmissionId: 'example' },
		);
		await node.execute.call(ctx);
		assert.equal(ctx.requests.length, 1);
		assert.equal(ctx.requests[0].body.post.target.boardId, value);
	});
}

test('Pinterest boards reject missing accounts and malformed board IDs', async () => {
	const ctx = context({ ...boardList, accountId: { value: '' } });
	await assert.rejects(node.execute.call(ctx), /connected Pinterest account/);
	assert.equal(ctx.requests.length, 0);
	await assert.rejects(
		node.execute.call(context(boardList, { items: [{ id: 123, name: 'A' }] })),
		/invalid Pinterest/,
	);
});

for (const contactsLimit of [0, 500, 'unlimited']) {
	test('User usage requires no extra inputs and preserves limit ' + contactsLimit, async () => {
		const usage = { accounts: 11, contacts: 3, contactsLimit, dmAccounts: 0 };
		const ctx = context(usageRead, usage);
		assert.deepEqual(await node.execute.call(ctx), [[{ json: usage, pairedItem: { item: 0 } }]]);
		assert.equal(ctx.requests[0].url, server + '/v2/users/me/usage');
		assert.equal(ctx.requests[0].method, 'GET');
		assert.equal(ctx.requests[0].qs, undefined);
	});
}

test('Usage rejects incomplete responses', async () => {
	await assert.rejects(node.execute.call(context(usageRead, {})), /invalid usage/);
});

for (const [params, status, hint] of [
	[boardList, 404, /reconnect/],
	[usageRead, 403, /plan permissions/],
	[usageRead, 401, /API key/],
]) {
	test(
		params.resource + ' explains HTTP ' + status + ' and supports continue on fail',
		async () => {
			const ctx = context(params, () => {
				throw Object.assign(new Error('Request failed'), { statusCode: status });
			});
			await assert.rejects(node.execute.call(ctx), hint);
			ctx.continueOnFail = () => true;
			const [[result]] = await node.execute.call(ctx);
			assert.match(result.json.error, hint);
		},
	);
}

test('Pinterest accepts safe numeric mappings and refuses rounded board IDs before publishing', async () => {
	const params = {
		resource: 'post',
		operation: 'create',
		platform: 'pinterest',
		accountId: { value: '123' },
		postContentText: 'Test Pin',
		postContentMediaUrls: 'https://example.invalid/image.png',
		pinterestBoardId: { mode: 'id', value: 12345 },
	};
	const ctx = context(params, { postSubmissionId: 'example' });
	await node.execute.call(ctx);
	assert.equal(ctx.requests[0].body.post.target.boardId, '12345');
	params.pinterestBoardId.value = Number(boards[0].id);
	await assert.rejects(node.execute.call(ctx), /ID as a string/);
	assert.equal(ctx.requests.length, 1);
});

const conversationList = { resource: 'conversation', operation: 'getAll' };
const thread = {
	id: 'cnv_a',
	platform: 'instagram',
	accountId: '100',
	participants: [{ username: '@sample', name: null }],
	createdAt: '2026-12-01T00:00:00Z',
	updatedAt: '2026-12-05T00:00:00Z',
};
const anonymousThread = {
	...thread,
	id: 'cnv_b',
	platform: 'facebook',
	participants: [{ username: null, name: null }],
};
const getConversation = {
	resource: 'conversation',
	operation: 'get',
	conversationId: { mode: 'list', value: thread.id },
};

test('Conversation defaults to 50 and returns no items for an empty inbox', async () => {
	const ctx = context(conversationList, { items: [] });
	assert.deepEqual(await node.execute.call(ctx), [[]]);
	assert.equal(ctx.requests.length, 1);
	assert.equal(ctx.requests[0].method, 'GET');
	assert.equal(ctx.requests[0].url, server + '/v2/conversations');
	assert.deepEqual(ctx.requests[0].qs, { limit: 50 });
});

test('Conversation follows opaque cursors with filters, stopping at the requested total', async () => {
	const filters = { platform: 'instagram', accountId: { __rl: true, mode: 'list', value: '100' } };
	const next = { ...thread, id: 'cnv_next' };
	const ctx = context({ ...conversationList, limit: 2, conversationFilters: filters }, ({ qs }) =>
		qs.cursor ? { items: [next], cursor: 'more' } : { items: [thread], cursor: 'a+/=' },
	);
	const [output] = await node.execute.call(ctx);
	assert.deepEqual(
		output,
		[thread, next].map((json) => ({ json, pairedItem: { item: 0 } })),
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[
			{ platform: 'instagram', accountId: '100', limit: 2 },
			{ platform: 'instagram', accountId: '100', limit: 1, cursor: 'a+/=' },
		],
	);
});

test('Conversation Return All uses pages up to 250 and supports an account without a platform', async () => {
	const ctx = context(
		{
			...conversationList,
			returnAll: true,
			conversationFilters: { accountId: '100', platform: 'all' },
		},
		({ qs }) => (qs.cursor ? { items: [thread] } : { items: [], cursor: 'more' }),
	);
	const [output] = await node.execute.call(ctx);
	assert.deepEqual(
		output.map((r) => r.json),
		[thread],
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[
			{ limit: 250, accountId: '100' },
			{ limit: 250, accountId: '100', cursor: 'more' },
		],
	);
});

test('Conversation stops repeated cursors and rejects malformed pages', async () => {
	const ctx = context(
		{ ...conversationList, returnAll: true },
		{ items: [thread], cursor: 'loop' },
	);
	await assert.rejects(node.execute.call(ctx), /repeated conversation cursor/);
	assert.equal(ctx.requests.length, 2);
	for (const bad of [{ items: null }, { items: [{}] }, { items: [], cursor: 42 }]) {
		await assert.rejects(
			node.execute.call(context(conversationList, bad)),
			/invalid conversation list/,
		);
	}
});

test('Conversation picker preserves anonymous participants and forwards the next cursor', async () => {
	const ctx = context(getConversation, { items: [thread, anonymousThread], cursor: 'next' });
	const result = await node.methods.listSearch.getConversations.call(ctx, '', 'prev');
	assert.deepEqual(ctx.requests[0].qs, { cursor: 'prev', limit: 50 });
	assert.deepEqual(result, {
		results: [
			{ name: 'Instagram · @sample · cnv_a', value: 'cnv_a' },
			{ name: 'Facebook · cnv_b', value: 'cnv_b' },
		],
		paginationToken: 'next',
	});
});

test('Conversation account filter offers messaging accounts and forwards the selected platform', async () => {
	const ctx = context(conversationList, {
		items: [
			{ id: '1', platform: 'facebook', fullname: 'Example' },
			{ id: '2', platform: 'instagram', username: '@sample' },
			{ id: '3', platform: 'youtube' },
		],
	});
	const result = await node.methods.listSearch.getAccounts.call(ctx);
	assert.deepEqual(
		result.results.map((r) => r.value),
		['1', '2'],
	);
	assert.deepEqual(ctx.requests[0].qs, {});
	const selected = context(
		{ ...conversationList, 'conversationFilters.platform': 'facebook' },
		{ items: [] },
	);
	await node.methods.listSearch.getAccounts.call(selected);
	assert.deepEqual(selected.requests[0].qs, { platform: 'facebook' });
});

test('Conversation detail accepts a list selection, manual ID and expression, preserving each item', async () => {
	const id = 'cnv_/a?b#123';
	for (const value of [id, { mode: 'id', value: id }, { mode: 'list', value: id }]) {
		const result = { ...thread, id };
		const ctx = context({ ...getConversation, conversationId: value }, result);
		assert.deepEqual(await node.execute.call(ctx), [[{ json: result, pairedItem: { item: 0 } }]]);
		assert.equal(ctx.requests[0].url, server + '/v2/conversations/' + encodeURIComponent(id));
		assert.equal(ctx.requests[0].method, 'GET');
		assert.equal(ctx.requests[0].qs, undefined);
	}
	await assert.rejects(
		node.execute.call(context(getConversation, anonymousThread)),
		/requested conversation/,
	);
});

test('Conversation rejects invalid filters, limits and missing IDs before making requests', async () => {
	for (const params of [
		{ ...conversationList, limit: 1.5 },
		{ ...conversationList, limit: 0 },
		{ ...conversationList, conversationFilters: { platform: 'twitter' } },
		{ ...conversationList, conversationFilters: { accountId: { mode: 'list', value: '' } } },
		...['', '.', '..'].map((conversationId) => ({ ...getConversation, conversationId })),
	]) {
		const ctx = context(params);
		await assert.rejects(node.execute.call(ctx), /Limit|Instagram|account|conversation ID/);
		assert.equal(ctx.requests.length, 0);
	}
});

for (const [status, hint] of [
	[401, /API key/],
	[403, /messaging permissions/],
	[404, /Get Many/],
	[429, /retrying/],
]) {
	test(
		'Conversation HTTP ' + status + ' provides guidance and continues with the next item',
		async () => {
			const ctx = context(getConversation, ({ url }) => {
				if (url.endsWith('/cnv_a'))
					throw Object.assign(new Error('Request failed'), { statusCode: status });
				return anonymousThread;
			});
			await assert.rejects(node.execute.call(ctx), hint);
			ctx.getInputData = () => [{ json: {} }, { json: {} }];
			ctx.getNodeParameter = (k, i) =>
				i === 1 && k === 'conversationId' ? anonymousThread.id : getConversation[k];
			ctx.continueOnFail = () => true;
			const [[first, second]] = await node.execute.call(ctx);
			assert.match(first.json.error, hint);
			assert.deepEqual(second, { json: anonymousThread, pairedItem: { item: 1 } });
		},
	);
}

const messageList = { resource: 'message', operation: 'getAll' };
const sampleMessage = {
	id: 'msg_123',
	conversationId: thread.id,
	platform: 'instagram',
	direction: 'incoming',
	senderId: '1000000000000000009',
	recipientId: '1000000000000000010',
	text: 'Where is the guide?',
	createdAt: '2026-12-30T10:00:00Z',
	status: 'delivered',
	errorCode: null,
	errorMessage: null,
};
const failedMessage = {
	...sampleMessage,
	id: 'msg_456',
	conversationId: null,
	platform: 'facebook',
	direction: 'outgoing',
	senderId: null,
	text: 'Sample reply',
	status: 'failed',
	errorCode: 123,
	errorMessage: 'Permission required',
	payload: { quickReplies: [{ title: 'Example', payload: 'test' }] },
};
const messageGet = { resource: 'message', operation: 'get', messageId: sampleMessage.id };

test('Message Get Many returns an empty list without filters or extra requests', async () => {
	const ctx = context(messageList, { items: [] });
	assert.deepEqual(await node.execute.call(ctx), [[]]);
	assert.equal(ctx.requests.length, 1);
	const [request] = ctx.requests;
	assert.equal(request.method, 'GET');
	assert.equal(request.url, server + '/v2/messages');
	assert.deepEqual(request.qs, { limit: 50 });
});

test('Message filters stay on every page, preserving order and stopping at the limit', async () => {
	const messageFilters = {
		conversationId: { mode: 'list', value: thread.id },
		accountId: { mode: 'id', value: '100' },
		platforms: ['instagram', 'facebook'],
	};
	const first = { ...sampleMessage, id: 'msg_first' };
	const ctx = context({ ...messageList, limit: 2, messageFilters }, ({ qs }) =>
		qs.cursor ? { items: [sampleMessage], cursor: 'more' } : { items: [first], cursor: 'a+/=' },
	);
	const [output] = await node.execute.call(ctx);
	assert.deepEqual(
		output,
		[first, sampleMessage].map((json) => ({ json, pairedItem: { item: 0 } })),
	);
	const filters = {
		conversationId: thread.id,
		accountId: '100',
		platform: messageFilters.platforms,
	};
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[
			{ ...filters, limit: 2 },
			{ ...filters, limit: 1, cursor: 'a+/=' },
		],
	);
	assert(ctx.requests.every((r) => r.arrayFormat === 'repeat'));
});

test('Message Return All preserves nullable IDs, errors and payloads without extra detail reads', async () => {
	const ctx = context({ ...messageList, returnAll: true }, ({ qs }) =>
		qs.cursor ? { items: [failedMessage] } : { items: [sampleMessage], cursor: 'next' },
	);
	const [output] = await node.execute.call(ctx);
	assert.deepEqual(
		output.map((r) => r.json),
		[sampleMessage, failedMessage],
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[{ limit: 250 }, { limit: 250, cursor: 'next' }],
	);
});

test('Message reports repeated cursors and malformed lists', async () => {
	const ctx = context({ ...messageList, returnAll: true }, { items: [], cursor: 'again' });
	await assert.rejects(node.execute.call(ctx), /repeated message cursor/);
	assert.equal(ctx.requests.length, 2);
	await assert.rejects(
		node.execute.call(context(messageList, { items: [thread] })),
		/invalid message list/,
	);
});

test('Message picker paginates without exposing text, sender or recipient', async () => {
	const ctx = context(messageGet, { items: [sampleMessage, failedMessage], cursor: 'new' });
	const { results, paginationToken } = await node.methods.listSearch.getMessages.call(
		ctx,
		'',
		'previous',
	);
	assert.equal(paginationToken, 'new');
	assert.deepEqual(ctx.requests[0].qs, { limit: 50, cursor: 'previous' });
	assert.deepEqual(results, [
		{ name: 'Instagram · incoming · 2026-12-30T10:00:00Z · msg_123', value: 'msg_123' },
		{ name: 'Facebook · outgoing · 2026-12-30T10:00:00Z · msg_456', value: 'msg_456' },
	]);
});

test('Message filters reuse the conversation picker and scope accounts to messaging platforms', async () => {
	const field = node.description.properties.find((p) => p.name === 'messageFilters');
	const conversation = field.options.find((f) => f.name === 'conversationId');
	assert.equal(conversation.modes[0].typeOptions.searchListMethod, 'getConversations');
	assert.ok(!conversation.required);
	for (const platforms of [[], ['instagram'], ['facebook', 'instagram']]) {
		const ctx = context(
			{ ...messageList, 'messageFilters.platforms': platforms },
			{
				items: [
					{ id: '1', platform: 'instagram' },
					{ id: '2', platform: 'youtube' },
				],
			},
		);
		const { results } = await node.methods.listSearch.getAccounts.call(ctx);
		assert.deepEqual(ctx.requests[0].qs, platforms.length === 1 ? { platform: 'instagram' } : {});
		assert.deepEqual(
			results.map((r) => r.value),
			['1'],
		);
	}
});

test('Message Get encodes an ID from a picker, expression or manual entry', async () => {
	const id = 'msg_/?#1';
	for (const value of [id, { mode: 'id', value: id }, { mode: 'list', value: id }]) {
		const response = { ...failedMessage, id };
		const ctx = context({ ...messageGet, messageId: value }, response);
		assert.deepEqual(await node.execute.call(ctx), [[{ json: response, pairedItem: { item: 0 } }]]);
		assert.equal(ctx.requests[0].method, 'GET');
		assert.equal(ctx.requests[0].url, server + '/v2/messages/' + encodeURIComponent(id));
		assert.equal(ctx.requests[0].qs, undefined);
	}
	await assert.rejects(node.execute.call(context(messageGet, failedMessage)), /requested message/);
});

test('Message rejects empty ID mappings and invalid filters before reading any messages', async () => {
	for (const params of [
		{ ...messageGet, messageId: '..' },
		{ ...messageGet, messageId: { value: '' } },
		{ ...messageList, messageFilters: { platforms: ['youtube'] } },
		{ ...messageList, messageFilters: { conversationId: { value: '' } } },
		{ ...messageList, messageFilters: { accountId: '' } },
		{ ...messageList, limit: 0 },
	]) {
		const ctx = context(params);
		await assert.rejects(node.execute.call(ctx), /message|account|Conversation|Limit/);
		assert.equal(ctx.requests.length, 0);
	}
});

test('Message errors explain permissions and unknown IDs while preserving the next input', async () => {
	const ctx = context(messageGet, ({ url }) => {
		if (url.endsWith('/msg_123')) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
		return failedMessage;
	});
	await assert.rejects(node.execute.call(ctx), /messaging permissions/);
	ctx.continueOnFail = () => true;
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	ctx.getNodeParameter = (k, i) =>
		i === 1 && k === 'messageId' ? failedMessage.id : messageGet[k];
	const [[first, second]] = await node.execute.call(ctx);
	assert.match(first.json.error, /reconnect/);
	assert.deepEqual(second, { json: failedMessage, pairedItem: { item: 1 } });
	await assert.rejects(
		node.execute.call(
			context(messageGet, () => {
				throw Object.assign(new Error('Missing'), { statusCode: 404 });
			}),
		),
		/Message → Get Many/,
	);
});

test('Message conversation picker scopes every page to the selected account and platform', async () => {
	const ctx = context(
		{
			...messageList,
			'messageFilters.platforms': ['instagram'],
			'messageFilters.accountId': { mode: 'list', value: '100' },
		},
		{ items: [thread] },
	);
	await node.methods.listSearch.getConversations.call(ctx, '', 'next');
	assert.deepEqual(ctx.requests[0].qs, {
		limit: 50,
		platform: 'instagram',
		accountId: '100',
		cursor: 'next',
	});
	const both = context(
		{ ...messageList, 'messageFilters.platforms': ['facebook', 'instagram'] },
		{ items: [] },
	);
	await node.methods.listSearch.getConversations.call(both);
	assert.deepEqual(both.requests[0].qs, { limit: 50 });
});

const sendBase = {
	resource: 'message',
	operation: 'send',
	platform: thread.platform,
	accountId: { value: thread.accountId },
	sendTo: 'recipient',
	recipientId: sampleMessage.senderId,
	messageText: 'Here is your guide.',
};
const sendReply = {
	...sendBase,
	sendTo: 'sender',
	incomingMessageId: { value: sampleMessage.id },
	recipientId: 'unused',
};
const sendComment = { ...sendBase, sendTo: 'comment', commentId: { value: 'cmt_21' } };
const replyComment = {
	id: 'cmt_21',
	platform: 'instagram',
	accountId: '100',
	authorId: '222',
	isAuthor: false,
	createdAt: new Date().toISOString(),
};
const queuedReply = {
	...failedMessage,
	platform: 'instagram',
	status: 'queued',
	errorCode: null,
	errorMessage: null,
	text: sendBase.messageText,
};

test('Message Send resolves the inbound sender, checks ownership and preserves the queued result', async () => {
	const ctx = context(sendReply, ({ url }) => {
		if (url.endsWith('/' + sampleMessage.id)) return sampleMessage;
		if (url.endsWith('/' + thread.id)) return thread;
		return queuedReply;
	});
	assert.deepEqual(await node.execute.call(ctx), [
		[{ json: queuedReply, pairedItem: { item: 0 } }],
	]);
	assert.deepEqual(
		ctx.requests.map((r) => [r.method, r.url]),
		[
			['GET', server + '/v2/messages/msg_123'],
			['GET', server + '/v2/conversations/cnv_a'],
			['POST', server + '/v2/messages'],
		],
	);
	assert.deepEqual(ctx.requests[2].body, {
		accountId: '100',
		target: { targetType: 'instagram', responseType: 'RESPONSE' },
		recipientId: sampleMessage.senderId,
		text: sendBase.messageText,
	});
});

test('Message Send private replies use the comment author and ignore hidden tag settings', async () => {
	const messageOptions = {
		responseType: 'MESSAGE_TAG',
		tag: 'unused',
		quickReplies: { reply: [{ title: 'Yes', payload: 'YES' }] },
	};
	const ctx = context({ ...sendComment, messageOptions }, ({ method }) =>
		method === 'GET' ? replyComment : queuedReply,
	);
	await node.execute.call(ctx);
	assert.equal(ctx.requests[0].url, server + '/v2/comments/cmt_21');
	assert.deepEqual(ctx.requests[1].body, {
		accountId: '100',
		recipientId: '222',
		text: sendBase.messageText,
		target: {
			targetType: 'instagram',
			commentId: 'cmt_21',
			quickReplies: [{ title: 'Yes', payload: 'YES' }],
		},
	});
});

test('Message Send checks the Facebook Page and passes explicit tags and buttons unchanged', async () => {
	const button = [
		{ type: 'web_url', url: 'https://example.invalid/guide', title: 'Guide' },
		{ type: 'postback', title: 'Help', payload: 'HELP' },
	];
	const page = { id: '900', accountId: '100' };
	const params = {
		...sendBase,
		platform: 'facebook',
		facebookPageId: { value: '900' },
		messageOptions: { responseType: 'MESSAGE_TAG', tag: 'ACCOUNT_UPDATE', buttons: { button } },
	};
	const ctx = context(params, ({ method }) => (method === 'GET' ? { items: [page] } : queuedReply));
	await node.execute.call(ctx);
	assert.equal(ctx.requests[0].url, server + '/v2/users/me/accounts/100/subaccounts');
	assert.deepEqual(ctx.requests[1].body.target, {
		targetType: 'facebook',
		pageId: '900',
		responseType: 'MESSAGE_TAG',
		tag: 'ACCOUNT_UPDATE',
		attachment: { type: 'button', buttons: button },
	});
	const wrongPage = context(params, { items: [{ ...page, accountId: '101' }] });
	await assert.rejects(node.execute.call(wrongPage), /connected/);
	assert.equal(wrongPage.requests.length, 1);
});

for (const [label, parameters, source, error] of [
	['outgoing message', sendReply, { ...sampleMessage, direction: 'outgoing' }, /incoming/],
	['unrelated message', sendReply, { ...sampleMessage, id: 'msg_other' }, /incoming/],
	['wrong account', sendReply, { ...thread, accountId: '999' }, /selected account/],
	['unrelated comment', sendComment, { ...replyComment, id: 'cmt_other' }, /chosen account/],
	[
		'another account’s comment',
		sendComment,
		{ ...replyComment, accountId: '999' },
		/chosen account/,
	],
	['own comment', sendComment, { ...replyComment, isAuthor: true }, /another person/],
	['expired comment', sendComment, { ...replyComment, createdAt: '2000-01-01' }, /last 7 days/],
]) {
	test('Message Send rejects ' + label + ' before sending', async () => {
		const ctx = context(parameters, ({ url }) =>
			source.id === thread.id && url.endsWith('/msg_123') ? sampleMessage : source,
		);
		await assert.rejects(node.execute.call(ctx), error);
		assert.ok(ctx.requests.every((r) => r.method === 'GET'));
	});
}

const sendButton = { type: 'postback', title: 'More', payload: 'MORE' };
for (const [label, changes, error] of [
	['Facebook without Page', { platform: 'facebook' }, /Facebook Page/],
	['username', { recipientId: '@contact' }, /platform user ID/],
	['rounded ID', { recipientId: Number(sampleMessage.senderId) }, /platform user ID/],
	['empty text', { messageText: '  ' }, /Message text/],
	['long Instagram text', { messageText: 'a'.repeat(1001) }, /1000/],
	['long Facebook text', { platform: 'facebook', messageText: 'a'.repeat(2001) }, /2000/],
	[
		'long button text',
		{ messageText: 'a'.repeat(641), messageOptions: { buttons: { button: [sendButton] } } },
		/640/,
	],
	['missing tag', { messageOptions: { responseType: 'MESSAGE_TAG' } }, /approved tag/],
	['mixed options', { messageOptions: { buttons: {}, quickReplies: {} } }, /not both/],
	[
		'four buttons',
		{ messageOptions: { buttons: { button: Array(4).fill(sendButton) } } },
		/1 to 3/,
	],
	[
		'insecure link',
		{
			messageOptions: {
				buttons: { button: [{ type: 'web_url', title: 'Guide', url: 'http://example.invalid' }] },
			},
		},
		/HTTPS/,
	],
	[
		'too many quick replies',
		{ messageOptions: { quickReplies: { reply: Array(14).fill(sendButton) } } },
		/1 to 13/,
	],
]) {
	test('Message Send validates ' + label + ' without a request', async () => {
		const ctx = context({ ...sendBase, ...changes });
		await assert.rejects(node.execute.call(ctx), error);
		assert.equal(ctx.requests.length, 0);
	});
}

for (const [status, data, error] of [
	[403, { code: 20101 }, /active contact limit/],
	[403, {}, /permissions/],
	[422, {}, /reply window/],
	[429, {}, /30 sends/],
	[undefined, {}, /unconfirmed/],
]) {
	test(
		'Message Send explains ' + (data.code || status || 'timeout') + ' without retrying',
		async () => {
			const ctx = context(sendBase, () => {
				throw Object.assign(new Error('Request failed'), { response: { status, data } });
			});
			await assert.rejects(node.execute.call(ctx), error);
			assert.equal(ctx.requests.length, 1);
			assert.equal(ctx.requests[0].method, 'POST');
		},
	);
}

test('Message Send continues after an ambiguous response without duplicating the first item', async () => {
	const ctx = context(sendBase, () => (ctx.requests.length === 1 ? {} : queuedReply));
	ctx.continueOnFail = () => true;
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	const [[first, second]] = await node.execute.call(ctx);
	assert.match(first.json.error, /unconfirmed/);
	assert.deepEqual(second, { json: queuedReply, pairedItem: { item: 1 } });
	assert.equal(ctx.requests.length, 2);
});

test('Message Send lists only incoming messages and external comments without exposing private text', async () => {
	for (const [parameters, source, hidden] of [
		[sendReply, sampleMessage, { ...sampleMessage, direction: 'outgoing' }],
		[sendComment, replyComment, { ...replyComment, isAuthor: true }],
	]) {
		const ctx = context(parameters, { items: [source, hidden], cursor: 'next' });
		const result = await node.methods.listSearch.getReplySources.call(ctx, '', 'page');
		assert.deepEqual(result, {
			results: [{ name: source.createdAt + ' · ' + source.id, value: source.id }],
			paginationToken: 'next',
		});
		const { qs } = ctx.requests[0];
		assert.equal(qs.accountId, '100');
		assert.equal(qs.platform, 'instagram');
		assert.equal(qs.cursor, 'page');
		assert.equal(Boolean(qs.since), parameters === sendComment);
	}
});

test('Message Send keeps incoming Facebook messages scoped to their receiving Page', async () => {
	const parameters = { ...sendReply, platform: 'facebook', facebookPageId: { value: '900' } };
	const other = { ...sampleMessage, platform: 'facebook', recipientId: '901' };
	const selected = { ...other, id: 'msg_page', recipientId: '900' };
	const ctx = context(parameters, ({ url }) => {
		if (url.endsWith('/subaccounts')) return { items: [{ id: '900', accountId: '100' }] };
		if (url.endsWith('/msg_123')) return other;
		if (url.endsWith('/cnv_a')) return { ...thread, platform: 'facebook' };
		return queuedReply;
	});
	await assert.rejects(node.execute.call(ctx), /selected Facebook Page/);
	assert.ok(ctx.requests.every(({ method }) => method === 'GET'));
	const picker = context(parameters, { items: [other, selected] });
	const { results } = await node.methods.listSearch.getReplySources.call(picker);
	assert.deepEqual(results.map(({ value }) => value), [selected.id]);
});

const commentList = { resource: 'comment', operation: 'getAll' };
const sampleComment = {
	id: 'cmt_top',
	accountId: '100',
	platform: 'instagram',
	text: 'Sample question',
	createdAt: '2026-12-28T00:00:00.000Z',
	status: 'posted',
	author: { username: null, name: null },
	authorId: null,
	isAuthor: false,
	parentCommentId: null,
	postId: null,
	platformPostId: '999999999999999999',
	platformCommentId: '9876543210987654321',
	errorCode: null,
	errorMessage: null,
};
const commentReply = {
	...sampleComment,
	id: 'cmt_reply',
	parentCommentId: sampleComment.id,
	postId: 'post_1',
	platformCommentId: null,
	isAuthor: true,
	status: 'failed',
	errorCode: 20203,
	errorMessage: 'Missing permission',
};
const commentGet = {
	resource: 'comment',
	operation: 'get',
	commentId: { mode: 'id', value: sampleComment.id },
};

test('Comment Get Many returns full comments without extra reads and handles an empty inbox', async () => {
	const ctx = context(commentList, { items: [commentReply, sampleComment] });
	const [rows] = await node.execute.call(ctx);
	assert.deepEqual(
		rows.map((r) => r.json),
		[commentReply, sampleComment],
	);
	assert.deepEqual(
		rows.map((r) => r.pairedItem.item),
		[0, 0],
	);
	assert.equal(ctx.requests.length, 1);
	assert.equal(ctx.requests[0].method, 'GET');
	assert.equal(ctx.requests[0].url, server + '/v2/comments');
	assert.deepEqual(ctx.requests[0].qs, { limit: 50 });
	assert.deepEqual(await node.execute.call(context(commentList, { items: [] })), [[]]);
});

test('Comment Get Many preserves every filter across cursor pages, including equal date bounds', async () => {
	const commentFilters = {
		accountId: { value: '100' },
		platforms: ['instagram', 'facebook'],
		postId: { value: 'submission_1' },
		parentCommentId: sampleComment.id,
		since: '2026-12-28T08:00:00+08:00',
		until: sampleComment.createdAt,
	};
	const ctx = context({ ...commentList, commentFilters, returnAll: true }, ({ qs }) =>
		qs.cursor ? { items: [commentReply] } : { items: [], cursor: 'page#2' },
	);
	const [rows] = await node.execute.call(ctx);
	assert.deepEqual(
		rows.map((r) => r.json),
		[commentReply],
	);
	const qs = {
		accountId: '100',
		platform: ['instagram', 'facebook'],
		postId: 'submission_1',
		parentCommentId: sampleComment.id,
		since: sampleComment.createdAt,
		until: sampleComment.createdAt,
		limit: 250,
	};
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[qs, { ...qs, cursor: 'page#2' }],
	);
	assert.ok(ctx.requests.every((r) => r.method === 'GET' && r.arrayFormat === 'repeat'));
});

test('Comment Get Many requests only the remaining count and accepts an open-ended date range', async () => {
	const ctx = context(
		{ ...commentList, limit: 251, commentFilters: { since: sampleComment.createdAt } },
		{ items: Array(250).fill(sampleComment), cursor: 'more' },
	);
	const [rows] = await node.execute.call(ctx);
	assert.equal(rows.length, 251);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs.limit),
		[250, 1],
	);
	assert.equal(ctx.requests[1].qs.since, sampleComment.createdAt);
	assert.equal(ctx.requests[1].qs.until, undefined);
});

for (const [name, commentFilters, error] of [
	['invalid platform', { platforms: ['youtube'] }, /Instagram or Facebook/],
	['empty Post', { postId: { value: '' } }, /Post filter/],
	['empty Parent Comment', { parentCommentId: ' ' }, /Parent Comment filter/],
	['invalid date', { since: 'not-a-date' }, /valid dates/],
	['reversed dates', { until: '2026-12-01', since: '2026-12-02' }, /Since at or before Until/],
]) {
	test('Comment Get Many rejects ' + name + ' before making a request', async () => {
		const ctx = context({ ...commentList, commentFilters });
		await assert.rejects(node.execute.call(ctx), error);
		assert.equal(ctx.requests.length, 0);
	});
}

test('Comment Get Many rejects a repeated cursor and malformed comments', async () => {
	const ctx = context({ ...commentList, returnAll: true }, { items: [], cursor: 'same' });
	await assert.rejects(node.execute.call(ctx), /repeated comment cursor/);
	assert.equal(ctx.requests.length, 2);
	await assert.rejects(
		node.execute.call(context(commentList, { items: [{ ...sampleComment, isAuthor: undefined }] })),
		/invalid comment list/,
	);
});

test('Comment Get looks up the Blotato ID, preserving failed Facebook replies and null fields', async () => {
	const row = { ...commentReply, platform: 'facebook', id: 'cmt_a/b?x' };
	const ctx = context({ ...commentGet, commentId: { mode: 'list', value: row.id } }, row);
	assert.deepEqual(await node.execute.call(ctx), [[{ json: row, pairedItem: { item: 0 } }]]);
	assert.equal(ctx.requests[0].url, server + '/v2/comments/cmt_a%2Fb%3Fx');
	assert.equal(ctx.requests[0].method, 'GET');
	await assert.rejects(node.execute.call(context(commentGet, row)), /requested comment/);
	await assert.rejects(
		node.execute.call(context({ ...commentGet, commentId: '..' })),
		/Blotato comment ID/,
	);
});

test('Comment failures explain permissions, lookups and invalid filters, with per-item recovery', async () => {
	for (const [parameters, code, hint] of [
		[commentGet, 403, /comment permissions/],
		[commentGet, 404, /45 days/],
		[commentList, 404, /parent comment IDs/],
		[commentList, 422, /date filters/],
	]) {
		const ctx = context(parameters, () => {
			throw Object.assign(new Error('Rejected'), { statusCode: code });
		});
		await assert.rejects(node.execute.call(ctx), hint);
	}
	const ctx = context(commentGet, () => {
		if (ctx.requests.length === 1) throw Object.assign(new Error('Missing'), { statusCode: 404 });
		return sampleComment;
	});
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	ctx.continueOnFail = () => true;
	const [[a, b]] = await node.execute.call(ctx);
	assert.match(a.json.error, /Comment → Get Many/);
	assert.deepEqual(b, { json: sampleComment, pairedItem: { item: 1 } });
});

test('Comment picker labels omit text and the parent picker only lists top-level comments', async () => {
	const rows = { items: [sampleComment, commentReply], cursor: 'next' };
	const ctx = context(commentGet, rows);
	const result = await node.methods.listSearch.getComments.call(ctx);
	assert.equal(result.results.length, 2);
	assert.equal(result.results[0].name, 'Instagram · cmt_top · ' + sampleComment.createdAt);
	assert.equal(result.paginationToken, 'next');
	const parent = context(
		{
			...commentList,
			'commentFilters.platforms': ['instagram'],
			'commentFilters.accountId': { value: '100' },
			'commentFilters.postId': { value: 'post_1' },
		},
		rows,
	);
	const options = await node.methods.listSearch.getComments.call(parent, '', 'page');
	assert.deepEqual(
		options.results.map((r) => r.value),
		['cmt_top'],
	);
	assert.deepEqual(parent.requests[0].qs, {
		platform: ['instagram'],
		accountId: '100',
		postId: 'post_1',
		limit: 50,
		cursor: 'page',
	});
});

test('Comment account and published post pickers follow the selected filters', async () => {
	const params = {
		...commentList,
		'commentFilters.platforms': ['facebook'],
		'commentFilters.accountId': { value: '100' },
	};
	const ctx = context(params, {
		items: [{ platform: 'facebook', id: '100', fullname: 'Sample' }],
		count: 1,
	});
	await node.methods.listSearch.getAccounts.call(ctx);
	assert.deepEqual(ctx.requests[0].qs, { platform: 'facebook' });
	await node.methods.listSearch.getPublishedPosts.call(ctx, 'guide', '20');
	assert.deepEqual(ctx.requests[1].qs, {
		platform: 'facebook',
		accountId: '100',
		query: 'guide',
		offset: 20,
		limit: 20,
	});
	const both = context(
		{ ...commentList, 'commentFilters.platforms': ['instagram', 'facebook'] },
		{
			items: [
				{ id: 'abc', platform: 'youtube' },
				{ id: 'post_2', platform: 'instagram' },
			],
			count: 2,
		},
	);
	const result = await node.methods.listSearch.getPublishedPosts.call(both);
	assert.deepEqual(
		result.results.map((r) => r.value),
		['post_2'],
	);
	assert.deepEqual(both.requests[0].qs, { limit: 20, offset: 0 });
});

test('Parent Comment picker skips pages of replies and stops on a repeated cursor', async () => {
	const ctx = context(commentList, ({ qs }) =>
		qs.cursor ? { items: [sampleComment] } : { items: [commentReply], cursor: 'older' },
	);
	const result = await node.methods.listSearch.getComments.call(ctx);
	assert.equal(result.results[0].value, sampleComment.id);
	assert.equal(ctx.requests.length, 2);
	const loop = context(commentList, { items: [commentReply], cursor: 'same' });
	await assert.rejects(node.methods.listSearch.getComments.call(loop), /repeated comment cursor/);
});

const createComment = {
	resource: 'comment',
	operation: 'create',
	publishedPostId: { mode: 'list', value: 'post_1' },
	commentText: 'Guide available.',
};
const replyToComment = {
	resource: 'comment',
	operation: 'reply',
	parentCommentId: { mode: 'id', value: 'cmt_top' },
	commentText: 'Yes, it does.',
};
const publicParent = { ...sampleComment, postId: 'post_1' };
const commentPost = { id: 'post_1', platform: 'instagram' };
const queuedComment = {
	...commentReply,
	id: 'cmt_new',
	status: 'queued',
	errorCode: null,
	errorMessage: null,
	text: replyToComment.commentText,
};

function publicCommentContext(parameters, parent = publicParent, post = commentPost) {
	return context(parameters, ({ url, method, body }) => {
		if (method === 'POST')
			return {
				...queuedComment,
				platform: post.platform,
				parentCommentId: body.parentCommentId ?? null,
				text: body.text,
			};
		return url.includes('/v2/comments/') ? parent : { publishedPost: post };
	});
}

test('Comment Create checks the published post, ignores hidden reply settings and sends only public text and post ID', async () => {
	const ctx = publicCommentContext({
		...createComment,
		parentCommentId: 'stale',
		commentOptions: { publishedPostId: 'other' },
	});
	const [[result]] = await node.execute.call(ctx);
	assert.deepEqual(
		ctx.requests.map((r) => [r.method, r.url]),
		[
			['GET', server + '/v2/published-posts/post_1'],
			['POST', server + '/v2/comments'],
		],
	);
	assert.deepEqual(ctx.requests[1].body, { postId: 'post_1', text: createComment.commentText });
	assert.equal(result.json.status, 'queued');
	assert.equal(result.json.parentCommentId, null);
});

test('Comment Reply resolves the parent’s Blotato post ID, preserves queued output and checks later failures with Get', async () => {
	const ctx = publicCommentContext({ ...replyToComment, publishedPostId: 'stale' });
	assert.deepEqual(await node.execute.call(ctx), [
		[{ json: queuedComment, pairedItem: { item: 0 } }],
	]);
	assert.deepEqual(
		ctx.requests.map((r) => [r.method, r.url]),
		[
			['GET', server + '/v2/comments/cmt_top'],
			['POST', server + '/v2/comments'],
		],
	);
	assert.deepEqual(ctx.requests[1].body, {
		postId: 'post_1',
		parentCommentId: 'cmt_top',
		text: replyToComment.commentText,
	});
	const failed = { ...queuedComment, status: 'failed', errorCode: 20201, errorMessage: 'Rejected' };
	const lookup = context({ ...commentGet, commentId: queuedComment.id }, failed);
	const [[result]] = await node.execute.call(lookup);
	assert.equal(lookup.requests[0].url, server + '/v2/comments/cmt_new');
	assert.deepEqual(result.json, failed);
});

test('Comment Reply accepts an explicit published post for a parent with no post ID', async () => {
	const ctx = publicCommentContext(
		{ ...replyToComment, commentOptions: { publishedPostId: { value: 'post_1' } } },
		sampleComment,
	);
	await node.execute.call(ctx);
	assert.equal(ctx.requests[1].url, server + '/v2/published-posts/post_1');
	assert.deepEqual(ctx.requests[2].body, {
		text: replyToComment.commentText,
		postId: 'post_1',
		parentCommentId: 'cmt_top',
	});
});

for (const [label, params, parent, post, hint] of [
	['blank comment', { ...createComment, commentText: '  ' }, null, null, /comment text/],
	['missing post', { ...createComment, publishedPostId: '' }, null, null, /published post/],
	[
		'wrong post ID',
		createComment,
		null,
		{ ...commentPost, id: 'post_2' },
		/requested published post/,
	],
	[
		'unsupported post',
		createComment,
		null,
		{ ...commentPost, platform: 'twitter' },
		/Instagram or Facebook/,
	],
	[
		'missing parent',
		{ ...replyToComment, parentCommentId: { value: '' }, publishedPostId: 'post_1' },
		null,
		null,
		/Parent Comment/,
	],
	['wrong parent ID', replyToComment, { ...publicParent, id: 'other' }, null, /requested comment/],
	[
		'reply to a reply',
		replyToComment,
		{ ...publicParent, parentCommentId: 'cmt_older' },
		null,
		/top-level/,
	],
	[
		'queued parent',
		replyToComment,
		{ ...publicParent, status: 'queued' },
		null,
		/posted top-level/,
	],
	[
		'deleted parent',
		replyToComment,
		{ ...publicParent, status: 'deleted' },
		null,
		/posted top-level/,
	],
	['missing parent post', replyToComment, sampleComment, null, /no post ID/],
	[
		'conflicting post',
		{ ...replyToComment, commentOptions: { publishedPostId: 'post_other' } },
		publicParent,
		null,
		/does not match/,
	],
	[
		'wrong platform',
		{ ...replyToComment, commentOptions: { publishedPostId: 'post_1' } },
		sampleComment,
		{ ...commentPost, platform: 'facebook' },
		/same platform/,
	],
	[
		'Instagram character overflow',
		{ ...createComment, commentText: 'a'.repeat(2201) },
		null,
		commentPost,
		/2200/,
	],
	[
		'Facebook character overflow',
		{ ...createComment, commentText: 'a'.repeat(8001) },
		null,
		{ ...commentPost, platform: 'facebook' },
		/8000/,
	],
	[
		'Facebook reply byte overflow',
		{ ...replyToComment, commentText: '🙂'.repeat(2000) + 'x' },
		{ ...publicParent, platform: 'facebook' },
		null,
		/8,000 UTF-8 bytes/,
	],
]) {
	test('Public comments stop before POST on ' + label, async () => {
		const ctx = publicCommentContext(params, parent, post);
		await assert.rejects(node.execute.call(ctx), hint);
		assert.ok(ctx.requests.every((r) => r.method === 'GET'));
	});
}

test('Public comments preserve exact character and UTF-8 boundaries', async () => {
	for (const [platform, params, text] of [
		['instagram', createComment, '🙂'.repeat(2200)],
		['facebook', createComment, 'a'.repeat(8000)],
		['facebook', replyToComment, '🙂'.repeat(2000)],
	]) {
		const ctx = publicCommentContext(
			{ ...params, commentText: text },
			{ ...publicParent, platform },
			{ ...commentPost, platform },
		);
		await node.execute.call(ctx);
		assert.equal(ctx.requests.at(-1).body.text, text);
	}
});

for (const [status, code, hint] of [
	[422, 20101, /active contact/],
	[422, 20203, /Reconnect Instagram/],
	[429, 0, /30 comment/],
	[403, 0, /permissions/],
	[404, 0, /published post/],
	[500, 0, /unconfirmed/],
	[undefined, 0, /avoid duplicates/],
]) {
	test(
		'Public comment errors explain ' + (code || status || 'timeout') + ' without retrying',
		async () => {
			const ctx = context(replyToComment, ({ method }) => {
				if (method === 'GET') return publicParent;
				throw Object.assign(new Error('Rejected'), { response: { status, data: { code } } });
			});
			await assert.rejects(node.execute.call(ctx), hint);
			assert.equal(ctx.requests.filter((r) => r.method === 'POST').length, 1);
		},
	);
}

test('Public comments retain pairing when a prior response lacks a queued ID', async () => {
	const ctx = context(replyToComment, ({ method }) =>
		method === 'GET' ? publicParent : ctx.requests.length === 2 ? {} : queuedComment,
	);
	ctx.continueOnFail = () => true;
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	const [[a, b]] = await node.execute.call(ctx);
	assert.match(a.json.error, /unconfirmed/);
	assert.deepEqual(b, { json: queuedComment, pairedItem: { item: 1 } });
	assert.equal(ctx.requests.filter((r) => r.method === 'POST').length, 2);
});

test('Reply picker lists only posted top-level comments and ignores stale read filters', async () => {
	const ctx = context(
		{ ...replyToComment, 'commentFilters.postId': 'stale' },
		{
			items: [
				sampleComment,
				commentReply,
				{ ...publicParent, status: 'queued' },
				{ ...publicParent, parentCommentId: 'parent' },
			],
		},
	);
	const options = await node.methods.listSearch.getComments.call(ctx);
	assert.deepEqual(
		options.results.map((r) => r.value),
		[sampleComment.id],
	);
	assert.deepEqual(ctx.requests[0].qs, { limit: 50 });
});

test('Comment Create finds an eligible published post after a page of unsupported platforms', async () => {
	const ctx = context(
		{
			...createComment,
			'commentFilters.platforms': ['instagram'],
			'commentFilters.accountId': 'stale',
		},
		({ qs }) =>
			qs.offset
				? { items: [{ id: 'fb-post', platform: 'facebook' }], count: 21 }
				: { items: Array(20).fill({ platform: 'youtube' }), count: 21 },
	);
	const options = await node.methods.listSearch.getPublishedPosts.call(ctx, 'sample');
	assert.deepEqual(
		options.results.map((r) => r.value),
		['fb-post'],
	);
	assert.deepEqual(ctx.requests[1].qs, { offset: 20, limit: 20, query: 'sample' });
});

const dmList = { resource: 'dmAutomation', operation: 'getAll' };
const dmGet = {
	resource: 'dmAutomation',
	operation: 'get',
	dmAutomationId: { mode: 'list', value: 'flow_1' },
};
const dmFlow = {
	id: 'flow_1',
	name: 'Guide',
	accountId: '123',
	platform: 'instagram',
	isActive: true,
	dmMessage: 'Sample content',
	target: { targetType: 'instagram' },
	triggers: [
		{
			id: 'trg_1',
			type: 'comment-received',
			keywords: ['Guide'],
			matchMode: 'exact',
			isActive: false,
		},
		{ id: 'trg_2', type: 'message-received', keywords: ['Hello'], matchMode: 'contains' },
	],
	webhook: {
		method: 'POST',
		url: 'https://example.invalid/private-url',
		headers: { authorization: 'private-header' },
	},
};
const dmStats = { triggered: 0, completed: 0, failed: 0, lastRunAt: null };
const dmItem = { ...dmFlow, stats: dmStats };

test('DM automations default to Get Many and use the standard list controls and locator', () => {
	const props = node.description.properties.filter((p) =>
		p.displayOptions?.show?.resource?.includes('dmAutomation'),
	);
	const field = (name) => props.find((p) => p.name === name);
	assert.equal(field('operation').default, 'getAll');
	assert.deepEqual(
		field('operation').options.map((o) => o.value),
		[
			'create',
			'delete',
			'get',
			'getAnalytics',
			'getAll',
			'listLogs',
			'listRuns',
			'update',
			'setTriggerStatus',
		],
	);
	assert.equal(field('returnAll').default, false);
	assert.equal(field('limit').default, 50);
	assert.deepEqual(
		field('dmAutomationId').modes.map((m) => m.name),
		['list', 'id'],
	);
});

test('DM automation list preserves stats and nested triggers without exposing webhook credentials', async () => {
	const ctx = context(dmList, { items: [dmItem] });
	const [rows] = await node.execute.call(ctx);
	assert.deepEqual(rows, [
		{ json: { ...dmItem, webhook: { method: 'POST' } }, pairedItem: { item: 0 } },
	]);
	assert.equal(ctx.requests[0].url, server + '/v2/dm-automations');
	assert.equal(ctx.requests[0].method, 'GET');
	assert.deepEqual(ctx.requests[0].qs, { limit: 50 });
	assert.equal(dmItem.webhook.headers.authorization, 'private-header');
	assert.deepEqual(await node.execute.call(context(dmList, { items: [] })), [[]]);
});

for (const all of [true, false]) {
	test(
		'DM automation pagination respects the 250-item page size and ' +
			(all ? 'Return All' : 'Limit'),
		async () => {
			const ctx = context({ ...dmList, returnAll: all, limit: 251 }, ({ qs }) =>
				qs.cursor
					? {
							items: [
								{ ...dmItem, id: 'flow_251' },
								{ ...dmItem, id: 'flow_252' },
							],
						}
					: {
							items: Array.from({ length: 250 }, (_, i) => ({ ...dmItem, id: 'flow_' + (i + 1) })),
							cursor: 'opaque+/=',
						},
			);
			const [rows] = await node.execute.call(ctx);
			assert.equal(rows.length, all ? 252 : 251);
			assert.equal(rows.at(-1).json.id, 'flow_' + rows.length);
			assert.deepEqual(
				ctx.requests.map((r) => r.qs),
				[{ limit: 250 }, { limit: all ? 250 : 1, cursor: 'opaque+/=' }],
			);
			assert.doesNotMatch(JSON.stringify(rows), /private-header|private-url/);
		},
	);
}

test('DM automation picker distinguishes duplicate names without exposing messages or webhook data', async () => {
	const ctx = context(
		{},
		{ items: [dmItem, { ...dmItem, id: 'flow_2', platform: 'facebook' }], cursor: 'next' },
	);
	const result = await node.methods.listSearch.getDmAutomations.call(ctx, '', 'page_two');
	assert.deepEqual(ctx.requests[0].qs, { limit: 50, cursor: 'page_two' });
	assert.deepEqual(result, {
		results: [
			{ name: 'Guide · Instagram · flow_1', value: 'flow_1' },
			{ name: 'Guide · Facebook · flow_2', value: 'flow_2' },
		],
		paginationToken: 'next',
	});
});

test('DM automation detail unwraps flow, keeps trigger states and supports archived IDs and input pairing', async () => {
	const other = {
		...dmFlow,
		platform: 'facebook',
		id: 'archived/id?',
		isActive: false,
		target: { targetType: 'facebook', pageId: '999' },
		publishedVersionId: null,
		webhook: null,
	};
	const ctx = context(dmGet, ({ url }) => ({ flow: url.endsWith('flow_1') ? dmFlow : other }));
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	ctx.getNodeParameter = (k, i) => (i === 1 && k === 'dmAutomationId' ? other.id : dmGet[k]);
	const [rows] = await node.execute.call(ctx);
	assert.deepEqual(rows[0], {
		json: { ...dmFlow, webhook: { method: 'POST' } },
		pairedItem: { item: 0 },
	});
	assert.equal(rows[1].json.id, other.id);
	assert.equal(rows[1].json.isActive, false);
	assert.equal(rows[1].json.target.pageId, '999');
	assert.deepEqual(rows[1].pairedItem, { item: 1 });
	assert.ok(!('stats' in rows[0].json));
	assert.deepEqual(
		ctx.requests.map((r) => r.url),
		[server + '/v2/dm-automations/flow_1', server + '/v2/dm-automations/archived%2Fid%3F'],
	);
	assert.ok(ctx.requests.every((r) => r.method === 'GET' && !r.body));
});

test('DM automation errors reject invalid IDs, mismatched details, unsafe limits and pagination loops', async () => {
	for (const dmAutomationId of ['  ', '.', '..', { value: '' }]) {
		const ctx = context({ ...dmGet, dmAutomationId });
		await assert.rejects(node.execute.call(ctx), /Choose a DM automation/);
		assert.equal(ctx.requests.length, 0);
	}
	for (const limit of [0, -1, 1.5, 'none']) {
		const ctx = context({ ...dmList, limit });
		await assert.rejects(node.execute.call(ctx), /positive whole/);
		assert.equal(ctx.requests.length, 0);
	}
	for (const response of [
		null,
		{ flow: { ...dmFlow, id: 'other' } },
		{ flow: { ...dmFlow, triggers: null } },
	])
		await assert.rejects(node.execute.call(context(dmGet, response)), /requested DM automation/);
	for (const response of [{ items: null }, { items: [], cursor: 4 }])
		await assert.rejects(
			node.execute.call(context(dmList, response)),
			/invalid DM automation list/,
		);
	await assert.rejects(
		node.execute.call(context(dmList, { items: [], cursor: 'again' })),
		/repeated DM automation cursor/,
	);
});

for (const [status, hint] of [
	[401, /API key/],
	[403, /permission/],
	[404, /not found/],
	[429, /rate limit/],
	[500, /Try again/],
]) {
	test('DM automation errors give safe guidance for HTTP ' + status, async () => {
		const ctx = context(dmGet, () => {
			throw Object.assign(new Error('private-header'), { response: { status, data: dmItem } });
		});
		await assert.rejects(node.execute.call(ctx), hint);
		ctx.continueOnFail = () => true;
		const [[row]] = await node.execute.call(ctx);
		assert.match(row.json.error, hint);
		assert.doesNotMatch(row.json.error, /private-header|private-url/);
	});
}

const draftParams = {
	resource: 'dmAutomation',
	operation: 'create',
	automationName: 'Guide',
	accountId: { value: '12345' },
	platform: 'instagram',
	dmPostId: { value: 'post_123' },
	commentKeywords: 'guide\n free template  \r\n',
	dmMessage: 'Here is the guide.',
};
const createdDraft = ({ body }) => ({
	flow: {
		id: 'flow_draft',
		...body,
		publishedVersionId: null,
		triggers: body.triggers.map((rule, i) => ({ ...rule, id: 'trg_' + i })),
	},
});

test('Create DM automation accepts an empty button list after removing the last row', async () => {
	const ctx = context({ ...draftParams, dmOptions: { buttons: { button: [] } } }, createdDraft);
	await node.execute.call(ctx);
	assert.deepEqual(ctx.requests[0].body.buttons, []);
});

test('Create DM automation always sends an inactive draft with default public replies explicitly disabled', async () => {
	const ctx = context(
		{
			...draftParams,
			isActive: true,
			facebookPageId: '900',
			dmOptions: { isActive: true, triggers: [{ id: 'stale' }] },
		},
		createdDraft,
	);
	const [[item]] = await node.execute.call(ctx);
	assert.equal(ctx.requests.length, 1);
	const req = ctx.requests[0];
	assert.equal(req.method, 'POST');
	assert.equal(req.url, server + '/v2/dm-automations');
	assert.deepEqual(req.body, {
		name: 'Guide',
		platform: 'instagram',
		accountId: '12345',
		target: { targetType: 'instagram' },
		triggers: [
			{
				type: 'comment-received',
				keywords: ['guide', 'free template'],
				matchMode: 'starts_or_ends_with',
				postId: 'post_123',
			},
		],
		dmMessage: 'Here is the guide.',
		buttons: [],
		commentReply: null,
		isActive: false,
	});
	assert.equal(item.json.id, 'flow_draft');
	assert.equal(item.json.isActive, false);
	assert.equal(item.json.triggers[0].id, 'trg_0');
	assert.deepEqual(item.pairedItem, { item: 0 });
});

test('DM automation uses explicit all posts and all comments alongside a separate message rule', async () => {
	const ctx = context(
		{
			...draftParams,
			dmTrigger: 'both',
			dmWatch: 'all',
			commentMatch: 'all',
			messageMatch: 'contains',
			messageKeywords: 'price, please',
			publicReply: 'default',
		},
		createdDraft,
	);
	await node.execute.call(ctx);
	const { body } = ctx.requests[0];
	assert.deepEqual(body.triggers, [
		{ type: 'comment-received', keywords: [], postId: null },
		{ type: 'message-received', keywords: ['price, please'], matchMode: 'contains' },
	]);
	assert.ok(!('commentReply' in body));
});

test('DM automation preserves custom replies, buttons and steps but never forwards webhook secrets', async () => {
	const variants = ['Sent {{mention}}', 'Look in your inbox', 'Check your requests'].map(
		(text) => ({ text }),
	);
	const dmOptions = {
		buttons: { button: [{ title: 'Guide', url: 'https://example.com/guide' }] },
		openingDm: { settings: { message: 'Tap below' } },
		followGate: { settings: { message: 'Follow us' } },
		emailGate: 'Your email?',
		followUp: { settings: { delayMinutes: 1380, message: 'Any questions?' } },
		webhook: {
			settings: {
				method: 'PATCH',
				url: 'https://example.com/callback',
				headers: { Authorization: 'private-header' },
			},
		},
	};
	const ctx = context(
		{ ...draftParams, publicReply: 'custom', replyVariants: { reply: variants }, dmOptions },
		createdDraft,
	);
	const [[{ json }]] = await node.execute.call(ctx);
	const { body } = ctx.requests[0];
	assert.deepEqual(body.commentReply, { variants });
	assert.deepEqual(body.buttons, [
		{ type: 'url', title: 'Guide', url: 'https://example.com/guide' },
	]);
	assert.deepEqual(body.openingDm, { message: 'Tap below', buttonTitle: 'SEND' });
	assert.deepEqual(body.followGate, { message: 'Follow us', buttonTitle: "I'm following" });
	assert.deepEqual(body.emailGate, { message: 'Your email?' });
	assert.deepEqual(body.followUp, dmOptions.followUp.settings);
	assert.deepEqual(body.webhook, { method: 'PATCH', url: 'https://example.com/callback' });
	assert.deepEqual(json.webhook, { method: 'PATCH' });
	assert.doesNotMatch(JSON.stringify(json), /private-header|callback/);
});

test('Facebook DM-only and empty drafts ignore stale comment controls and Instagram follow settings', async () => {
	const ctx = context(
		{
			...draftParams,
			platform: 'facebook',
			facebookPageId: { value: '900' },
			dmTrigger: 'message',
			messageKeywords: 'GO',
			messageMatch: 'exact',
			publicReply: 'custom',
			dmOptions: {
				openingDm: {},
				followGate: {},
				followUp: { settings: { message: 'Checking in', delayMinutes: 1 } },
			},
		},
		createdDraft,
	);
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	const get = ctx.getNodeParameter;
	ctx.getNodeParameter = (key, i, fallback) =>
		key === 'dmTrigger' && i === 1 ? 'none' : get(key, i, fallback);
	const [items] = await node.execute.call(ctx);
	assert.equal(items[1].pairedItem.item, 1);
	assert.deepEqual(items[0].json.triggers, [
		{ type: 'message-received', keywords: ['GO'], matchMode: 'exact', id: 'trg_0' },
	]);
	assert.deepEqual(items[1].json.triggers, []);
	for (const { body } of ctx.requests) {
		assert.deepEqual(body.target, { targetType: 'facebook', pageId: '900' });
		assert.equal(body.isActive, false);
		assert.equal(body.commentReply, null);
		assert.ok(!body.followGate && !body.openingDm);
	}
});

const badReplies = (text) => ({
	publicReply: 'custom',
	replyVariants: { reply: [{ text }, { text: 'Received!' }, { text: 'Sent!' }] },
});
for (const [label, params, pattern] of [
	['empty name', { automationName: ' ' }, /Name/],
	['long name', { automationName: 'a'.repeat(61) }, /60/],
	['unsupported platform', { platform: 'tiktok' }, /Instagram/],
	['empty account', { accountId: '' }, /account/],
	['missing Page', { platform: 'facebook' }, /Page/],
	['missing post', { dmPostId: { value: ' ' } }, /post ID/],
	['invalid scope', { dmWatch: 'other' }, /On Any Post or Reel/],
	['blank keywords', { commentKeywords: ' \n ' }, /Match All/],
	['missing DM keywords', { dmTrigger: 'both' }, /Match All/],
	['unknown match', { commentMatch: 'substring' }, /match mode/],
	['injected trigger', { dmTrigger: 'any' }, /trigger/],
	['oversize DM', { dmMessage: 'x'.repeat(641) }, /640/],
	['missing variants', { publicReply: 'custom' }, /3 to 6/],
	['mention alone', badReplies(' {{mention}} '), /besides/],
	['expanded mention', badReplies('x'.repeat(2170) + '{{mention}}'), /31 per mention/],
	['extra buttons', { dmOptions: { buttons: { button: Array(4).fill({}) } } }, /3 link/],
	[
		'unsafe button',
		{ dmOptions: { buttons: { button: [{ title: 'Go', url: 'file:///test' }] } } },
		/HTTP/,
	],
	[
		'missing opening DM',
		{ dmOptions: { followUp: { settings: { message: 'Check', delayMinutes: 1 } } } },
		/Opening DM/,
	],
	[
		'delay too long',
		{
			dmTrigger: 'message',
			messageMatch: 'all',
			dmOptions: { followUp: { settings: { delayMinutes: 1381 } } },
		},
		/1380/,
	],
	[
		'webhook credentials',
		{ dmOptions: { webhook: { settings: { url: 'https://user:secret@example.com' } } } },
		/without credentials/,
	],
	['webhook method', { dmOptions: { webhook: { settings: { method: 'TRACE' } } } }, /method/],
]) {
	test('DM draft rejects ' + label + ' before making a request', async () => {
		const ctx = context({ ...draftParams, ...params }, createdDraft);
		await assert.rejects(node.execute.call(ctx), pattern);
		assert.equal(ctx.requests.length, 0);
	});
}

for (const [label, response, hint] of [
	['active response', { flow: { ...dmFlow, isActive: true } }, /active automation/],
	['missing confirmation', {}, /before retrying/],
	['wrong account', { flow: { ...dmFlow, isActive: false } }, /before retrying/],
	[
		'timeout',
		() => {
			throw new Error('private-url');
		},
		/before retrying/,
	],
	[
		'permission',
		() => {
			throw Object.assign(new Error('private-url'), { statusCode: 403 });
		},
		/permission/,
	],
	[
		'validation',
		() => {
			throw Object.assign(new Error('private-url'), { statusCode: 422 });
		},
		/tracked post/,
	],
]) {
	test(
		'DM automation Create handles ' + label + ' without leaking details or retrying',
		async () => {
			const ctx = context(draftParams, response);
			ctx.continueOnFail = () => true;
			const [[row]] = await node.execute.call(ctx);
			assert.match(row.json.error, hint);
			assert.doesNotMatch(row.json.error, /private-url/);
			assert.equal(ctx.requests.length, 1);
		},
	);
}

test('DM draft post picker uses the selected platform and account', async () => {
	const ctx = context(
		{ ...draftParams, operation: 'create' },
		{
			items: [
				{ id: 'p1', platform: 'instagram' },
				{ id: 'p2', platform: 'facebook' },
			],
			count: 2,
		},
	);
	const result = await node.methods.listSearch.getPublishedPosts.call(ctx, 'Guide');
	assert.deepEqual(
		result.results.map((r) => r.value),
		['p1'],
	);
	assert.deepEqual(ctx.requests[0].qs, {
		platform: 'instagram',
		accountId: '12345',
		query: 'Guide',
		limit: 20,
		offset: 0,
	});
});

function automationEdit(dmUpdates = {}, dmStatus = 'keep', flow = dmFlow) {
	return context({ ...dmGet, operation: 'update', dmUpdates, dmStatus }, ({ method, body }) => {
		if (method === 'GET') return { flow };
		const next = { ...flow, ...body.patch };
		return { flow: { ...next, triggers: next.triggers.map((r, i) => ({ ...r, id: 'new_' + i })) } };
	});
}

test('Update DM automation defaults to keeping status, with explicit activation and billing notice', () => {
	const field = (name) => node.description.properties.find((p) => p.name === name);
	assert.equal(field('dmStatus').default, 'keep');
	assert.equal(field('dmStatus').noDataExpression, true);
	assert.deepEqual(field('activationNotice').displayOptions.show.dmStatus, ['activate']);
	assert.match(field('activationNotice').displayName, /charge/);
	assert.ok(field('dmAutomationId').displayOptions.show.operation.includes('update'));
});

test('a text-only edit sends one minimal PATCH and strips callbacks from the response', async () => {
	const ctx = automationEdit(
		{
			dmMessage: 'New text',
			isActive: true,
			triggers: [],
			platform: 'facebook',
			accountId: '456',
			target: {},
			stats: {},
		},
		'keep',
		{ ...dmFlow, isActive: false },
	);
	const [[result]] = await node.execute.call(ctx);
	assert.equal(ctx.requests.length, 1);
	assert.equal(ctx.requests[0].method, 'PATCH');
	assert.equal(ctx.requests[0].url, server + '/v2/dm-automations/flow_1');
	assert.deepEqual(ctx.requests[0].body, { patch: { dmMessage: 'New text' } });
	assert.equal(result.json.triggers[0].id, 'new_0');
	assert.equal(result.json.isActive, false);
	assert.deepEqual(result.json.webhook, { method: 'POST' });
	assert.deepEqual(result.pairedItem, { item: 0 });
});

test('a trigger edit keeps post, match mode, disabled state and sibling, then returns fresh IDs', async () => {
	const before = {
		...dmFlow,
		triggers: [{ ...dmFlow.triggers[0], postId: 'post_9' }, dmFlow.triggers[1]],
	};
	const ctx = automationEdit(
		{
			commentTrigger: {
				settings: {
					keywordMode: 'replace',
					keywords: 'new\nother',
					postId: 'stale',
					isActive: true,
				},
			},
		},
		'keep',
		before,
	);
	const [[{ json }]] = await node.execute.call(ctx);
	assert.deepEqual(
		ctx.requests.map((r) => r.method),
		['GET', 'PATCH'],
	);
	assert.deepEqual(ctx.requests[1].body, {
		patch: {
			triggers: [
				{
					type: 'comment-received',
					postId: 'post_9',
					keywords: ['new', 'other'],
					matchMode: 'exact',
					isActive: false,
				},
				{ type: 'message-received', keywords: ['Hello'], matchMode: 'contains' },
			],
		},
	});
	assert.deepEqual(
		json.triggers.map((t) => t.id),
		['new_0', 'new_1'],
	);
	assert.equal(before.triggers[0].id, 'trg_1');
});

test('changing a post leaves keywords intact and Match All clears only the selected keywords', async () => {
	const ctx = automationEdit({
		commentTrigger: { settings: { watch: 'one', postId: 'post_5' } },
		messageTrigger: { settings: { keywordMode: 'all', keywords: 'stale' } },
	});
	await node.execute.call(ctx);
	const [comment, dm] = ctx.requests[1].body.patch.triggers;
	assert.deepEqual(comment.keywords, ['Guide']);
	assert.equal(comment.postId, 'post_5');
	assert.deepEqual(dm.keywords, []);
	assert.equal(dm.matchMode, 'contains');
});

test('activate with a new rule and preserve draft status when omitted', async () => {
	const draft = { ...dmFlow, isActive: false, triggers: [] };
	const ctx = automationEdit(
		{
			commentTrigger: {
				settings: { keywordMode: 'replace', keywords: 'abc', matchMode: 'exact', watch: 'all' },
			},
		},
		'activate',
		draft,
	);
	await node.execute.call(ctx);
	assert.deepEqual(ctx.requests[1].body.patch, {
		isActive: true,
		triggers: [{ type: 'comment-received', keywords: ['abc'], postId: null, matchMode: 'exact' }],
	});
	const paused = automationEdit({}, 'draft');
	await node.execute.call(paused);
	assert.deepEqual(paused.requests[0].body, { patch: { isActive: false } });
});

test('explicit removals distinguish empty arrays from null and can move to draft atomically', async () => {
	const ctx = automationEdit(
		{
			remove: [
				'webhook',
				'openingDm',
				'commentReply',
				'emailGate',
				'followGate',
				'followUp',
				'buttons',
				'messageTrigger',
				'commentTrigger',
			],
		},
		'draft',
	);
	await node.execute.call(ctx);
	assert.deepEqual(ctx.requests[1].body.patch, {
		isActive: false,
		buttons: [],
		triggers: [],
		emailGate: null,
		followGate: null,
		followUp: null,
		openingDm: null,
		webhook: null,
		commentReply: null,
	});
});

test('replace optional steps together with explicit removals and no unrelated changes', async () => {
	const fields = {
		remove: ['commentTrigger'],
		name: 'New name',
		emailGate: 'Email?',
		followUp: { settings: { message: 'Follow up', delayMinutes: 10 } },
		buttons: { button: [{ title: 'Guide', url: 'https://example.com/guide' }] },
		webhook: {
			settings: { method: 'POST', url: 'https://example.com/send', headers: { secret: 'hidden' } },
		},
	};
	const ctx = automationEdit(fields);
	const [[result]] = await node.execute.call(ctx);
	assert.deepEqual(ctx.requests[1].body.patch, {
		name: 'New name',
		emailGate: { message: 'Email?' },
		triggers: [{ type: 'message-received', keywords: ['Hello'], matchMode: 'contains' }],
		followUp: { message: 'Follow up', delayMinutes: 10 },
		buttons: [{ type: 'url', title: 'Guide', url: 'https://example.com/guide' }],
		webhook: { method: 'POST', url: 'https://example.com/send' },
	});
	assert.deepEqual(result.json.webhook, { method: 'POST' });
});

test('comment follow-up can reuse an existing opening DM without overwriting it', async () => {
	const ctx = automationEdit(
		{
			followUp: { settings: { message: 'Checking in', delayMinutes: 5 } },
			commentReply: {
				reply: [{ text: 'Sent!' }, { text: 'Check your inbox' }, { text: 'Here you go' }],
			},
		},
		'keep',
		{ ...dmFlow, openingDm: { message: 'Tap' } },
	);
	await node.execute.call(ctx);
	assert.deepEqual(Object.keys(ctx.requests[1].body.patch).sort(), ['commentReply', 'followUp']);
});

for (const [label, fields, pattern, status = 'keep', overrides = {}] of [
	['empty changes', {}, /Add a field/],
	['invalid status', {}, /status/, 'yes'],
	['blank DM', { dmMessage: '  ' }, /Message must contain/],
	['invalid removal', { remove: ['accountId'] }, /valid fields/],
	['empty button selection', { buttons: {} }, /link buttons/],
	['empty button list', { buttons: { button: [] } }, /link buttons/],
	['conflict', { remove: ['emailGate'], emailGate: 'Email?' }, /replaced and removed/],
	[
		'empty keywords',
		{ commentTrigger: { settings: { keywordMode: 'replace', keywords: '\n' } } },
		/keywords/,
	],
	[
		'missing post',
		{ commentTrigger: { settings: { watch: 'one', postId: ' ' } } },
		/tracked Blotato/,
	],
	[
		'unselected scope',
		{ commentTrigger: { settings: { keywordMode: 'all' } } },
		/On a Specific Post or Reel/,
		'keep',
		{ triggers: [] },
	],
	['empty trigger changes', { messageTrigger: { settings: {} } }, /at least one change/],
	[
		'duplicate types',
		{ remove: ['commentTrigger'] },
		/safely replace/,
		'keep',
		{ triggers: [dmFlow.triggers[0], dmFlow.triggers[0]] },
	],
	['last active trigger', { remove: ['messageTrigger'] }, /active trigger/],
	['all triggers', { remove: ['commentTrigger', 'messageTrigger'] }, /Move to Draft/],
	[
		'activation with no active trigger',
		{},
		/active trigger/,
		'activate',
		{ isActive: false, triggers: [dmFlow.triggers[0]] },
	],
	[
		'follow gate on Facebook',
		{ followGate: { settings: { message: 'Follow' } } },
		/Instagram/,
		'keep',
		{ platform: 'facebook' },
	],
	[
		'opening DM removal',
		{ remove: ['openingDm'] },
		/Opening DM/,
		'keep',
		{ openingDm: { message: 'Tap' }, followUp: { message: 'Hello' } },
	],
	[
		'no comment trigger',
		{ openingDm: { settings: { message: 'Tap' } } },
		/comment trigger/,
		'keep',
		{ triggers: [dmFlow.triggers[1]] },
	],
]) {
	test('Update blocks ' + label + ' before PATCH', async () => {
		const ctx = automationEdit(fields, status, { ...dmFlow, ...overrides });
		await assert.rejects(node.execute.call(ctx), pattern);
		assert.ok(ctx.requests.every((r) => r.method === 'GET'));
	});
}

for (const [status, hint] of [
	[402, /billing/],
	[403, /permission/],
	[404, /automation ID/],
	[422, /DM slots/],
	[429, /rate limit/],
	[500, /unconfirmed/],
]) {
	test(
		'DM update handles HTTP ' + status + ' without exposing raw errors or retrying',
		async () => {
			const ctx = context({ ...dmGet, operation: 'update', dmStatus: 'activate' }, ({ method }) => {
				if (method === 'GET') return { flow: { ...dmFlow, isActive: false } };
				throw Object.assign(new Error('private-url'), {
					statusCode: status,
					response: { data: dmFlow },
				});
			});
			ctx.continueOnFail = () => true;
			const [[item]] = await node.execute.call(ctx);
			assert.match(item.json.error, hint);
			assert.doesNotMatch(item.json.error, /private-url|private-header/);
			assert.deepEqual(
				ctx.requests.map((r) => r.method),
				['GET', 'PATCH'],
			);
		},
	);
}

test('Update rejects a mismatched response and pairs errors with the right input', async () => {
	const ctx = context({ ...dmGet, operation: 'update', dmStatus: 'draft' }, () => ({
		flow: dmFlow,
	}));
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	ctx.continueOnFail = () => true;
	const [items] = await node.execute.call(ctx);
	assert.deepEqual(
		items.map((i) => i.pairedItem.item),
		[0, 1],
	);
	assert.ok(items.every((i) => i.json.error.includes('unconfirmed')));
});

const triggerParams = {
	...dmGet,
	operation: 'setTriggerStatus',
	dmTriggerType: 'comment-received',
	dmTriggerStatus: 'enable',
};
const [commentRule, messageRule] = dmFlow.triggers;
const enabledComment = { ...commentRule, isActive: true, postId: null };
const disableMessage = {
	...triggerParams,
	dmTriggerType: 'message-received',
	dmTriggerStatus: 'disable',
};
test('Update Trigger needs explicit trigger and status choices', () => {
	const field = (name) => node.description.properties.find((p) => p.name === name);
	assert.ok(field('dmAutomationId').displayOptions.show.operation.includes('setTriggerStatus'));
	for (const key of ['dmTriggerType', 'dmTriggerStatus']) {
		const f = field(key);
		assert.equal(f.default, '');
		assert.equal(f.required, true);
		assert.deepEqual(f.displayOptions.show.operation, ['setTriggerStatus']);
	}
	assert.match(field('dmTriggerNotice').displayName, /immediately/);
});
for (const [field, value] of [
	['dmTriggerType', ''],
	['dmTriggerType', 'all'],
	['dmTriggerStatus', ''],
	['dmTriggerStatus', false],
	['dmTriggerStatus', 'toggle'],
]) {
	test(
		'Update Trigger rejects ' + field + ' = ' + JSON.stringify(value) + ' before any request',
		async () => {
			const ctx = context({ ...triggerParams, [field]: value });
			await assert.rejects(node.execute.call(ctx), /Choose/);
			assert.deepEqual(ctx.requests, []);
		},
	);
}

test('Update Trigger looks up current IDs on every item after a content edit and sets a stable state', async () => {
	let count = 0;
	const ctx = context(
		{
			...triggerParams,
			dmAutomationId: { mode: 'id', value: 'flow/a' },
			triggerId: 'stale',
			dmStatus: 'activate',
		},
		({ method, body }) => {
			if (method === 'GET')
				return {
					flow: {
						...dmFlow,
						id: 'flow/a',
						triggers: [messageRule, { ...commentRule, id: 'id/' + ++count, isActive: count > 1 }],
					},
				};
			return {
				trigger: {
					...enabledComment,
					id: 'id/' + count,
					isActive: body.patch.isActive,
					webhook: dmFlow.webhook,
				},
				flow: dmFlow,
			};
		},
	);
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	const [items] = await node.execute.call(ctx);
	assert.deepEqual(
		ctx.requests.map((r) => r.method),
		['GET', 'PATCH', 'GET', 'PATCH'],
	);
	for (const [i, item] of items.entries()) {
		const id = 'id/' + (i + 1);
		const path = server + '/v2/dm-automations/flow%2Fa';
		assert.equal(ctx.requests[2 * i].url, path);
		const req = ctx.requests[2 * i + 1];
		assert.equal(req.url, path + '/triggers/' + encodeURIComponent(id));
		assert.deepEqual(req.body, { patch: { isActive: true } });
		assert.deepEqual(item, { json: { ...enabledComment, id }, pairedItem: { item: i } });
	}
});
for (const live of [true, false]) {
	test(
		'Disable a direct message trigger on ' +
			(live ? 'a live flow with a second trigger' : 'a draft with no other enabled trigger'),
		async () => {
			const flow = {
				...dmFlow,
				isActive: live,
				triggers: [live ? enabledComment : commentRule, { ...messageRule, isActive: true }],
			};
			const trigger = { ...messageRule, isActive: false };
			const ctx = context(disableMessage, ({ method }) =>
				method === 'GET' ? { flow } : { trigger },
			);
			const [[item]] = await node.execute.call(ctx);
			assert.deepEqual(item.json, trigger);
			assert.equal(ctx.requests.length, 2);
			assert.equal(ctx.requests[1].url, server + '/v2/dm-automations/flow_1/triggers/trg_2');
			assert.deepEqual(ctx.requests[1].body, { patch: { isActive: false } });
		},
	);
}
test('Enabling a rule on a Facebook draft does not activate the parent', async () => {
	const ctx = context(triggerParams, ({ method }) =>
		method === 'GET'
			? { flow: { ...dmFlow, platform: 'facebook', isActive: false } }
			: { trigger: enabledComment },
	);
	await node.execute.call(ctx);
	assert.deepEqual(
		ctx.requests.map((r) => r.url),
		[server + '/v2/dm-automations/flow_1', server + '/v2/dm-automations/flow_1/triggers/trg_1'],
	);
});
for (const [label, triggers] of [
	['missing', [messageRule]],
	['duplicate type', [commentRule, { ...commentRule, id: 'another' }]],
	['duplicate ID', [commentRule, { ...messageRule, id: commentRule.id }]],
	['blank ID', [{ ...commentRule, id: ' ' }]],
	['unsafe ID', [{ ...commentRule, id: '..' }]],
]) {
	test('Update Trigger avoids a write for ' + label, async () => {
		const ctx = context(triggerParams, { flow: { ...dmFlow, triggers } });
		await assert.rejects(node.execute.call(ctx), /unique trigger/);
		assert.deepEqual(
			ctx.requests.map((r) => r.method),
			['GET'],
		);
	});
}
test('Update Trigger blocks disabling the last enabled trigger before writing', async () => {
	const ctx = context(disableMessage, { flow: dmFlow });
	await assert.rejects(node.execute.call(ctx), /Move to Draft/);
	assert.equal(ctx.requests.length, 1);
});
for (const [code, hint, apiCode] of [
	[401, /API key/],
	[403, /permission/],
	[404, /may have changed/],
	[422, /Move to Draft/, 20303],
	[422, /Check the selected/],
	[429, /rate limit/],
	[500, /unconfirmed/],
]) {
	test(
		'Update Trigger handles ' +
			code +
			' ' +
			(apiCode ?? '') +
			' without retry or leaking response data',
		async () => {
			const ctx = context(disableMessage, ({ method }) => {
				if (method === 'GET')
					return { flow: { ...dmFlow, triggers: [enabledComment, messageRule] } };
				throw Object.assign(new Error('private-header'), {
					response: { status: code, data: { code: apiCode, message: 'private-url' } },
				});
			});
			ctx.continueOnFail = () => true;
			const [[item]] = await node.execute.call(ctx);
			assert.match(item.json.error, hint);
			assert.doesNotMatch(item.json.error, /private/);
			assert.deepEqual(
				ctx.requests.map((r) => r.method),
				['GET', 'PATCH'],
			);
		},
	);
}
for (const [label, trigger] of [
	['missing', undefined],
	['wrong id', { ...enabledComment, id: 'different' }],
	['wrong type', { ...enabledComment, type: 'message-received' }],
	['wrong state', commentRule],
]) {
	test('Update Trigger treats ' + label + ' in PATCH response as unconfirmed', async () => {
		const ctx = context(triggerParams, ({ method }) =>
			method === 'GET' ? { flow: dmFlow } : { trigger },
		);
		await assert.rejects(node.execute.call(ctx), /unconfirmed/);
		assert.equal(ctx.requests.length, 2);
	});
}
for (const result of ['confirmed', 'omitted', 'new ID', 'read failed']) {
	test(
		'Update Trigger verifies an omitted state with a single readback — ' + result,
		async () => {
			let reads = 0;
			const ctx = context(triggerParams, ({ method }) => {
				if (method === 'PATCH') return { trigger: { ...enabledComment, isActive: undefined } };
				if (!reads++) return { flow: dmFlow };
				if (result === 'read failed') throw new Error('private-header');
				const rule = { ...enabledComment };
				if (result === 'new ID') rule.id = 'new';
				if (result === 'omitted') delete rule.isActive;
				return { flow: { ...dmFlow, triggers: [rule] } };
			});
			if (result === 'confirmed') {
				const [[item]] = await node.execute.call(ctx);
				assert.deepEqual(item.json, enabledComment);
			} else await assert.rejects(node.execute.call(ctx), /unconfirmed/);
			assert.deepEqual(
				ctx.requests.map((r) => r.method),
				['GET', 'PATCH', 'GET'],
			);
		},
	);
}

test('Blotato labels keep the existing n8n operation and parameter values', () => {
	const props = node.description.properties;
	const field = (name) => props.find((p) => p.name === name);
	const label = (p, value) => p.options.find((o) => o.value === value).name;
	for (const [resource, value, expected] of [
		['dmAutomation', 'setTriggerStatus', 'Update Trigger'],
		['scheduledPost', 'cancel', 'Delete'],
		['postingSlot', 'replaceTargets', 'Update Targets'],
		['comment', 'create', 'Post'],
		['media', 'uploadFile', 'Presigned Upload (Local Files)'],
	]) {
		const operation = props.find(
			(p) => p.name === 'operation' && p.displayOptions?.show?.resource?.includes(resource),
		);
		assert.equal(label(operation, value), expected);
	}
	assert.equal(label(field('resource'), 'postingSlot'), 'Schedule Slot');
	assert.equal(label(field('dmStatus'), 'activate'), 'Publish');
	assert.equal(label(field('dmTrigger'), 'comment'), 'Comments');
	assert.equal(label(field('dmTriggerType'), 'message-received'), 'Sends a DM');
	assert.equal(label(field('dmWatch'), 'one'), 'On a Specific Post or Reel');
	const updates = field('dmUpdates').options;
	const remove = updates.find((o) => o.name === 'remove');
	for (const [key, title] of Object.entries({
		followGate: 'Ask for a Follow',
		emailGate: 'Ask for an Email Address',
		webhook: 'Call a Webhook',
		openingDm: 'Send an Opening DM',
		followUp: 'Send a Follow-Up',
	})) {
		for (const list of [field('dmOptions').options, updates])
			assert.equal(list.find((o) => o.name === key).displayName, title);
		assert.equal(label(remove, key), title);
	}
});

const deleteDm = { ...dmGet, operation: 'delete' };
const archivedDm = { ...dmFlow, isActive: false, publishedVersionId: null };
test('Delete a DM automation uses the existing picker and explains remaining deliveries', () => {
	const field = (name) => node.description.properties.find((p) => p.name === name);
	const op = node.description.properties.find(
		(p) => p.name === 'operation' && p.displayOptions?.show?.resource?.includes('dmAutomation'),
	);
	const deletion = op.options.find((o) => o.value === 'delete');
	assert.equal(deletion.name, 'Delete');
	assert.match(deletion.description, /explicitly requested/);
	assert.ok(field('dmAutomationId').displayOptions.show.operation.includes('delete'));
	const notice = field('dmDeleteNotice');
	assert.deepEqual(notice.displayOptions.show, {
		resource: ['dmAutomation'],
		operation: ['delete'],
	});
	assert.match(notice.displayName, /Queued messages/);
	assert.match(notice.displayName, /Follow-ups/);
});
test('Delete sends a bodyless request, returns the ID and keeps webhook secrets out of results', async () => {
	const ctx = context(
		{ ...deleteDm, dmStatus: 'activate', dmUpdates: { name: 'stale' } },
		{ flow: archivedDm },
	);
	const [[out]] = await node.execute.call(ctx);
	assert.deepEqual(ctx.requests, [
		{ method: 'DELETE', url: server + '/v2/dm-automations/flow_1', json: true },
	]);
	assert.deepEqual(out, {
		json: { ...archivedDm, webhook: { method: 'POST' } },
		pairedItem: { item: 0 },
	});
});
test('Delete handles repeated and distinct IDs per input without changing the parent via Update', async () => {
	const ids = ['flow/a?x=1', 'flow/a?x=1', '42'];
	const ctx = context(deleteDm, ({ url }) => ({
		flow: { ...archivedDm, id: decodeURIComponent(url.split('/').pop()) },
	}));
	ctx.getInputData = () => ids.map((id) => ({ json: { id } }));
	const read = ctx.getNodeParameter;
	ctx.getNodeParameter = (key, i, def) =>
		key === 'dmAutomationId' ? { mode: 'id', value: ids[i] } : read(key, i, def);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(
		ctx.requests.map((r) => r.method),
		ids.map(() => 'DELETE'),
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.url),
		ids.map((id) => server + '/v2/dm-automations/' + encodeURIComponent(id)),
	);
	assert.deepEqual(
		out.map((r) => [r.pairedItem.item, r.json.id, r.json.isActive]),
		ids.map((id, i) => [i, id, false]),
	);
});
for (const value of ['', '  ', '.', '..', null, false, {}]) {
	test(
		'Delete rejects an invalid automation ID before sending a request ' + JSON.stringify(value),
		async () => {
			const ctx = context({ ...deleteDm, dmAutomationId: { mode: 'id', value } });
			await assert.rejects(node.execute.call(ctx), /Choose a DM automation/);
			assert.equal(ctx.requests.length, 0);
		},
	);
}
for (const [label, flow] of [
	['no result', undefined],
	['still live', dmFlow],
	['wrong ID', { ...archivedDm, id: 'wrong' }],
	['false string', { ...archivedDm, isActive: 'false' }],
	['incomplete', { id: dmFlow.id, isActive: false }],
]) {
	test('Delete treats ' + label + ' as unconfirmed and never retries', async () => {
		const ctx = context(deleteDm, { flow });
		await assert.rejects(node.execute.call(ctx), /Deletion is unconfirmed/);
		assert.equal(ctx.requests.length, 1);
	});
}
for (const [status, hint] of [
	[401, /API key/],
	[403, /permission/],
	[404, /not found/],
	[429, /rate limit/],
	[500, /unconfirmed/],
	[undefined, /unconfirmed/],
]) {
	test(
		'Delete safely handles ' + (status ?? 'a timeout') + ' and preserves pairing on continueOnFail',
		async () => {
			let count = 0;
			const ctx = context(deleteDm, () => {
				if (count++ === 0)
					throw Object.assign(new Error('private-url'), {
						response: { status, data: { message: 'private-header' } },
					});
				return { flow: archivedDm };
			});
			ctx.continueOnFail = () => true;
			ctx.getInputData = () => [{ json: {} }, { json: {} }];
			const [out] = await node.execute.call(ctx);
			assert.equal(ctx.requests.length, 2);
			assert.deepEqual(
				out.map((o) => o.pairedItem.item),
				[0, 1],
			);
			assert.match(out[0].json.error, hint);
			assert.equal(out[1].json.id, dmFlow.id);
			assert.doesNotMatch(JSON.stringify(out), /private-url|private-header/);
		},
	);
}

const listRuns = { ...dmGet, operation: 'listRuns' };
const runStates = ['completed', 'expired', 'failed', 'running', 'superseded', 'waiting'];
const sampleRun = {
	id: 'run_1',
	contactId: '178400000000000001',
	platform: 'instagram',
	status: 'completed',
	createdAt: '2026-12-30T15:54:00Z',
	updatedAt: '2026-12-30T16:00:00Z',
};
const runFailure = {
	message: 'Messaging window expired',
	code: 20102,
	action: 'Ask the contact to message again.',
	details: { retryable: false },
};

test('List Runs reuses the automation picker and has only Since and Status filters', () => {
	const props = node.description.properties.filter((p) =>
		p.displayOptions?.show?.resource?.includes('dmAutomation'),
	);
	const field = (name) => props.find((p) => p.name === name);
	assert.equal(field('operation').options.find((o) => o.value === 'listRuns').name, 'List Runs');
	for (const key of ['dmAutomationId', 'limit', 'returnAll'])
		assert.ok(field(key).displayOptions.show.operation.includes('listRuns'));
	assert.deepEqual(field('dmRunFilters').displayOptions.show.operation, ['listRuns']);
	const [since, status] = field('dmRunFilters').options;
	assert.deepEqual(
		[since.name, since.type, status.name, status.type],
		['since', 'dateTime', 'status', 'multiOptions'],
	);
	assert.deepEqual(
		status.options.map((o) => o.value),
		runStates,
	);
});
test('List Runs returns all statuses in API order and keeps failure details as data', async () => {
	const runs = runStates.map((status, i) => ({
		...sampleRun,
		id: 'run_' + i,
		status,
		...(status === 'failed' && { error: runFailure }),
	}));
	const ctx = context(
		{ ...listRuns, dmRunFilters: { status: [], since: '', until: 'stale', platform: 'facebook' } },
		{ items: runs },
	);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(
		out.map((o) => o.json),
		runs,
	);
	assert.ok(out.every((o) => o.pairedItem.item === 0));
	assert.equal(ctx.requests.length, 1);
	const [request] = ctx.requests;
	assert.equal(request.method, 'GET');
	assert.equal(request.url, server + '/v2/dm-automations/flow_1/runs');
	assert.deepEqual(request.qs, { limit: 50 });
	assert.deepEqual(await node.execute.call(context(listRuns, { items: [] })), [[]]);
});
for (const all of [false, true]) {
	test(
		'List Runs sends all filters across pages and respects ' +
			(all ? 'Return All' : 'the total limit'),
		async () => {
			const dmRunFilters = { status: ['waiting', 'failed'], since: '2026-12-31T00:00:00+08:00' };
			const ctx = context(
				{
					...listRuns,
					dmRunFilters,
					returnAll: all,
					limit: 251,
					dmAutomationId: { mode: 'id', value: 'flow /?#' },
				},
				({ qs }) => ({
					items: Array.from({ length: qs.cursor ? 2 : 250 }, (_, i) => ({
						...sampleRun,
						status: 'waiting',
						id: 'run_' + (i + (qs.cursor ? 250 : 0)),
					})),
					...(!qs.cursor && { cursor: 'opaque+/=' }),
				}),
			);
			const [out] = await node.execute.call(ctx);
			assert.equal(out.length, all ? 252 : 251);
			assert.equal(out.at(-1).json.id, 'run_' + (out.length - 1));
			const filters = { status: dmRunFilters.status, since: '2026-12-30T16:00:00.000Z' };
			assert.deepEqual(
				ctx.requests.map((r) => r.qs),
				[
					{ ...filters, limit: 250 },
					{ ...filters, limit: all ? 250 : 1, cursor: 'opaque+/=' },
				],
			);
			assert.ok(
				ctx.requests.every(
					(r) =>
						r.arrayFormat === 'repeat' &&
						r.url === server + '/v2/dm-automations/flow%20%2F%3F%23/runs',
				),
			);
		},
	);
}
test('List Runs continues past an empty page and stops when limit reached', async () => {
	const ctx = context({ ...listRuns, limit: 1 }, ({ qs }) =>
		qs.cursor ? { items: [sampleRun], cursor: 'unused' } : { items: [], cursor: 'next' },
	);
	const [out] = await node.execute.call(ctx);
	assert.equal(out.length, 1);
	assert.equal(ctx.requests.length, 2);
});
test('List Runs scopes automation IDs, filters, cursor tracking and pairing to each input', async () => {
	const ctx = context(listRuns, ({ qs }) => ({
		items: [{ ...sampleRun, status: qs.status[0] }],
		...(!qs.cursor && { cursor: 'same' }),
	}));
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	const read = ctx.getNodeParameter;
	ctx.getNodeParameter = (key, i, def) =>
		key === 'dmAutomationId'
			? { mode: 'id', value: 'flow_' + i }
			: key === 'dmRunFilters'
				? { status: [i ? 'expired' : 'running'] }
				: read(key, i, def);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(
		out.map((o) => [o.pairedItem.item, o.json.status]),
		[
			[0, 'running'],
			[0, 'running'],
			[1, 'expired'],
			[1, 'expired'],
		],
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.url.split('/').at(-2)),
		['flow_0', 'flow_0', 'flow_1', 'flow_1'],
	);
});
for (const [label, params, hint] of [
	['empty ID', { dmAutomationId: { value: ' ' } }, /Choose a DM/],
	['path segment', { dmAutomationId: '..' }, /Choose a DM/],
	['invalid status', { dmRunFilters: { status: ['failed', 'draft'] } }, /statuses/],
	['scalar status', { dmRunFilters: { status: 'running' } }, /statuses/],
	['invalid date', { dmRunFilters: { since: 'invalid' } }, /Since/],
	['zero limit', { limit: 0 }, /Limit/],
	['fractional limit', { limit: 1.2 }, /Limit/],
]) {
	test('List Runs rejects ' + label + ' before calling Blotato', async () => {
		const ctx = context({ ...listRuns, ...params });
		await assert.rejects(node.execute.call(ctx), hint);
		assert.equal(ctx.requests.length, 0);
	});
}
for (const [label, response, hint] of [
	['repeated cursor', { items: [], cursor: 'same' }, /repeated/],
	['invalid cursor', { items: [sampleRun], cursor: 123 }, /invalid/],
	['missing items', {}, /invalid/],
	['missing ID', { items: [{ ...sampleRun, id: '' }] }, /invalid/],
	['missing contact', { items: [{ ...sampleRun, contactId: undefined }] }, /invalid/],
	['unknown status', { items: [{ ...sampleRun, status: 'draft' }] }, /invalid/],
	['unknown platform', { items: [{ ...sampleRun, platform: 'other' }] }, /invalid/],
	[
		'malformed error',
		{ items: [{ ...sampleRun, status: 'failed', error: { code: 99 } }] },
		/invalid/,
	],
]) {
	test('List Runs stops on ' + label, async () => {
		const ctx = context(listRuns, response);
		await assert.rejects(node.execute.call(ctx), hint);
		assert.equal(ctx.requests.length, label === 'repeated cursor' ? 2 : 1);
	});
}
test('List Runs handles request failures separately from a failed run and suppresses server details', async () => {
	const ctx = context(listRuns, () => {
		throw Object.assign(new Error('private-header'), {
			response: { status: 404, data: { message: 'private-url' } },
		});
	});
	ctx.continueOnFail = () => true;
	const [[item]] = await node.execute.call(ctx);
	assert.match(item.json.error, /automation not found/);
	assert.doesNotMatch(JSON.stringify(item), /private-url|private-header/);
	assert.equal(item.pairedItem.item, 0);
});

const listLogs = { ...dmGet, operation: 'listLogs' };
const sampleLog = {
	id: 'log_1',
	flowRunId: 'run_1',
	nodeId: 'nd_1',
	level: 'error',
	message: 'Messaging window expired',
	context: { details: { retryable: false } },
	createdAt: '2026-12-30T16:11:00Z',
};

test('List Logs uses the automation picker and exposes only the optional Flow Run ID filter', () => {
	const field = (name) =>
		node.description.properties.find(
			(p) => p.name === name && p.displayOptions?.show?.resource?.includes('dmAutomation'),
		);
	assert.equal(field('operation').options.find((o) => o.value === 'listLogs').name, 'List Logs');
	for (const key of ['dmAutomationId', 'returnAll', 'limit'])
		assert.ok(field(key).displayOptions.show.operation.includes('listLogs'));
	const filters = field('dmLogFilters');
	assert.deepEqual(filters.displayOptions.show.operation, ['listLogs']);
	assert.deepEqual(filters.default, {});
	assert.deepEqual(
		filters.options.map((f) => [f.name, f.displayName, f.type]),
		[['flowRunId', 'Flow Run ID', 'string']],
	);
});
test('List Logs keeps all levels as data, preserves run-wide entries and omits unsupported filters', async () => {
	const logs = [
		sampleLog,
		{ ...sampleLog, id: 'log_2', flowRunId: 'run_2', level: 'warning' },
		{ ...sampleLog, id: 'log_3', nodeId: null, level: 'info', context: {} },
	];
	const ctx = context(
		{
			...listLogs,
			dmLogFilters: { level: 'error', since: 'stale' },
			dmRunFilters: { status: ['failed'] },
		},
		{ items: logs.map((log) => ({ ...log, extra: 'unexpected' })) },
	);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(
		out.map((o) => o.json),
		logs,
	);
	assert.equal(ctx.requests.length, 1);
	const [request] = ctx.requests;
	assert.equal(request.method, 'GET');
	assert.equal(request.url, server + '/v2/dm-automations/flow_1/logs');
	assert.deepEqual(request.qs, { limit: 50 });
	assert.deepEqual(await node.execute.call(context(listLogs, { items: [] })), [[]]);
});
for (const all of [false, true]) {
	test(
		'List Logs keeps the run filter across pages with ' + (all ? 'Return All' : 'a total limit'),
		async () => {
			const ctx = context(
				{
					...listLogs,
					dmAutomationId: { mode: 'id', value: 'flow /?#' },
					dmLogFilters: { flowRunId: ' run_1 ' },
					limit: 251,
					returnAll: all,
				},
				({ qs }) => ({
					items: Array.from({ length: qs.cursor ? 2 : 250 }, (_, i) => ({
						...sampleLog,
						id: 'log_' + (i + (qs.cursor ? 250 : 0)),
					})),
					...(!qs.cursor && { cursor: 'opaque+/=' }),
				}),
			);
			const [out] = await node.execute.call(ctx);
			assert.equal(out.length, all ? 252 : 251);
			assert.equal(out.at(-1).json.id, 'log_' + (out.length - 1));
			assert.deepEqual(
				ctx.requests.map((r) => r.qs),
				[
					{ limit: 250, flowRunId: 'run_1' },
					{ limit: all ? 250 : 1, cursor: 'opaque+/=', flowRunId: 'run_1' },
				],
			);
			assert.ok(
				ctx.requests.every((r) => r.url === server + '/v2/dm-automations/flow%20%2F%3F%23/logs'),
			);
		},
	);
}
test('List Logs pairs each log with its input run when multiple runs arrive', async () => {
	const ctx = context(listLogs, ({ qs }) => ({
		items: [{ ...sampleLog, flowRunId: qs.flowRunId }],
	}));
	ctx.getInputData = () => [{ json: { id: 'run_1' } }, { json: { id: 'run_2' } }];
	const read = ctx.getNodeParameter;
	ctx.getNodeParameter = (key, i, def) =>
		key === 'dmLogFilters' ? { flowRunId: ctx.getInputData()[i].json.id } : read(key, i, def);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(
		out.map((o) => [o.pairedItem.item, o.json.flowRunId]),
		[
			[0, 'run_1'],
			[1, 'run_2'],
		],
	);
});
for (const [label, params, hint] of [
	['missing automation', { dmAutomationId: { value: ' ' } }, /Choose a DM/],
	['blank run ID', { dmLogFilters: { flowRunId: ' ' } }, /Flow Run ID/],
	['undefined run ID', { dmLogFilters: { flowRunId: undefined } }, /Flow Run ID/],
	['numeric run ID', { dmLogFilters: { flowRunId: 123 } }, /Flow Run ID/],
	['malformed filters', { dmLogFilters: [] }, /Flow Run ID/],
	['negative limit', { limit: -1 }, /Limit/],
]) {
	test('List Logs rejects ' + label + ' before calling Blotato', async () => {
		const ctx = context({ ...listLogs, ...params });
		await assert.rejects(node.execute.call(ctx), hint);
		assert.equal(ctx.requests.length, 0);
	});
}
for (const [label, change] of [
	['missing ID', { id: undefined }],
	['empty run ID', { flowRunId: ' ' }],
	['missing node ID', { nodeId: undefined }],
	['unknown level', { level: 'critical' }],
	['missing message', { message: null }],
	['invalid context', { context: [] }],
	['missing timestamp', { createdAt: null }],
]) {
	test('List Logs stops on ' + label, async () => {
		const ctx = context(listLogs, { items: [{ ...sampleLog, ...change }] });
		await assert.rejects(node.execute.call(ctx), /invalid DM automation log/);
	});
}
test('List Logs rejects a different run on a later page without returning partial results', async () => {
	const ctx = context({ ...listLogs, dmLogFilters: { flowRunId: 'run_1' } }, ({ qs }) =>
		qs.cursor
			? { items: [{ ...sampleLog, flowRunId: 'run_2' }] }
			: { items: [sampleLog], cursor: 'next' },
	);
	await assert.rejects(node.execute.call(ctx), /different run/);
	assert.equal(ctx.requests.length, 2);
});
test('List Logs stops on a repeated cursor', async () => {
	const ctx = context(listLogs, { items: [], cursor: 'same' });
	await assert.rejects(node.execute.call(ctx), /repeated/);
	assert.equal(ctx.requests.length, 2);
});
test('List Logs reports HTTP failures without exposing server details', async () => {
	const ctx = context(listLogs, () => {
		throw Object.assign(new Error('private-header'), {
			response: { status: 403, data: { message: 'private-url' } },
		});
	});
	ctx.continueOnFail = () => true;
	const [[item]] = await node.execute.call(ctx);
	assert.match(item.json.error, /permission/);
	assert.doesNotMatch(JSON.stringify(item), /private-url|private-header/);
	assert.equal(item.pairedItem.item, 0);
});

const dmAnalytics = { ...dmGet, operation: 'getAnalytics' };
const activeCounts = { triggered: 120, completed: 108, failed: 7, issues: 2 };
const zeroCounts = { triggered: 0, completed: 0, failed: 0, issues: 0 };

test('DM Automation Get Analytics only needs the existing automation picker', () => {
	const props = node.description.properties.filter((p) =>
		p.displayOptions?.show?.resource?.includes('dmAutomation'),
	);
	const operation = props.find((p) => p.name === 'operation');
	assert.equal(operation.options.find((o) => o.value === 'getAnalytics').name, 'Get Analytics');
	assert.deepEqual(
		props
			.filter((p) => p.displayOptions.show.operation?.includes('getAnalytics'))
			.map((p) => p.name),
		['dmAutomationId'],
	);
});

test('Get Analytics requests one automation without list filters and returns only the four counts', async () => {
	const ctx = context(
		{ ...dmAnalytics, returnAll: true, limit: 10, dmRunFilters: { status: ['failed'] } },
		{ analytics: { ...activeCounts, extra: 'unexpected' }, cursor: 'unused' },
	);
	assert.deepEqual(await node.execute.call(ctx), [
		[{ json: activeCounts, pairedItem: { item: 0 } }],
	]);
	assert.equal(ctx.requests.length, 1);
	const [request] = ctx.requests;
	assert.equal(request.method, 'GET');
	assert.equal(request.url, server + '/v2/dm-automations/flow_1/analytics');
	assert.equal(request.qs, undefined);
	assert.equal(request.body, undefined);
});

test('Get Analytics pairs zero and nonzero results with their own input IDs and encodes path segments', async () => {
	const ctx = context(dmAnalytics, ({ url }) => ({
		analytics: url.includes('/flow_1/') ? activeCounts : zeroCounts,
	}));
	ctx.getInputData = () => [{ json: { id: 'flow_1' } }, { json: { id: 'flow /?#' } }];
	const read = ctx.getNodeParameter;
	ctx.getNodeParameter = (key, i, def) =>
		key === 'dmAutomationId'
			? { mode: 'id', value: ctx.getInputData()[i].json.id }
			: read(key, i, def);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(out, [
		{ json: activeCounts, pairedItem: { item: 0 } },
		{ json: zeroCounts, pairedItem: { item: 1 } },
	]);
	assert.deepEqual(
		ctx.requests.map((r) => r.url),
		['flow_1', 'flow%20%2F%3F%23'].map((id) => server + '/v2/dm-automations/' + id + '/analytics'),
	);
});
for (const id of [' ', '.', '..']) {
	test(
		'Get Analytics rejects invalid automation ID ' +
			JSON.stringify(id) +
			' before making a request',
		async () => {
			const ctx = context({ ...dmAnalytics, dmAutomationId: { mode: 'id', value: id } });
			await assert.rejects(node.execute.call(ctx), /Choose a DM automation/);
			assert.equal(ctx.requests.length, 0);
		},
	);
}
for (const [label, response] of [
	['missing wrapper', activeCounts],
	['null analytics', { analytics: null }],
	['missing issues', { analytics: { triggered: 1, completed: 1, failed: 0 } }],
	['string count', { analytics: { ...activeCounts, completed: '108' } }],
	['fractional count', { analytics: { ...activeCounts, failed: 1.5 } }],
	['negative count', { analytics: { ...activeCounts, issues: -1 } }],
	['unsafe count', { analytics: { ...activeCounts, triggered: Number.MAX_SAFE_INTEGER + 1 } }],
]) {
	test('Get Analytics rejects ' + label, async () => {
		await assert.rejects(
			node.execute.call(context(dmAnalytics, response)),
			/invalid DM automation analytics/,
		);
	});
}
test('Get Analytics can continue after a request error without exposing server details', async () => {
	const ctx = context(dmAnalytics, () => {
		if (ctx.requests.length === 1)
			throw Object.assign(new Error('private-header'), {
				response: { status: 404, data: { message: 'private-url' } },
			});
		return { analytics: zeroCounts };
	});
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	ctx.continueOnFail = () => true;
	const [[first, second]] = await node.execute.call(ctx);
	assert.match(first.json.error, /automation not found/);
	assert.doesNotMatch(JSON.stringify(first), /private-header|private-url/);
	assert.equal(first.pairedItem.item, 0);
	assert.deepEqual(second, { json: zeroCounts, pairedItem: { item: 1 } });
});

const topPosts = { resource: 'analytics', operation: 'topPosts' };
const analyticsPlatforms = [
	'bluesky',
	'facebook',
	'instagram',
	'pinterest',
	'threads',
	'tiktok',
	'twitter',
	'youtube',
];
const topRankings = {
	Views: 'views_count',
	Likes: 'likes_count',
	Comments: 'comments_count',
	Reach: 'reach_count',
};
const pendingPost = {
	id: '98434',
	content: 'Awaiting metrics',
	postUrl: null,
	platform: 'tiktok',
	createdAt: '2026-12-27T09:00:00Z',
	mediaUrls: [],
	metricsHistory: [],
};
const postSnapshot = {
	fetchedAt: '2026-12-28T09:00:00Z',
	metrics: { viewsCount: '9007199254740993', commentsCount: '0', sharesCount: '8' },
};
const rankedPost = {
	...pendingPost,
	id: '98431',
	platform: 'instagram',
	postUrl: 'https://example.invalid/post',
	mediaUrls: ['https://example.invalid/photo.jpg'],
	latestMetrics: postSnapshot,
	metricsHistory: [
		{ fetchedAt: '2026-12-27T12:00:00Z', metrics: { viewsCount: '9' } },
		postSnapshot,
	],
};

test('Analytics exposes Top Posts with Ranked By, a capped Limit and optional filters', () => {
	const resource = node.description.properties.find((p) => p.name === 'resource');
	assert.equal(resource.options.find((o) => o.value === 'analytics').name, 'Analytics');
	assert.equal(resource.default, 'post');
	const props = node.description.properties.filter((p) =>
		p.displayOptions?.show?.resource?.includes('analytics'),
	);
	const field = (name) => props.find((p) => p.name === name);
	assert.equal(field('operation').options.find((o) => o.value === 'topPosts').name, 'Top Posts');
	assert.equal(field('sortBy').displayName, 'Ranked By');
	assert.equal(field('sortBy').default, 'views_count');
	assert.deepEqual(
		field('sortBy').options.map((o) => [o.name, o.value]),
		Object.entries(topRankings),
	);
	assert.equal(field('topPostsLimit').displayName, 'Limit');
	assert.equal(field('topPostsLimit').default, 20);
	assert.deepEqual(field('topPostsLimit').typeOptions, { minValue: 1, maxValue: 100 });
	assert.equal(field('returnAll'), undefined);
	const filters = field('analyticsFilters');
	assert.deepEqual(filters.default, {});
	assert.deepEqual(
		filters.options.map((f) => [f.name, f.type]),
		[
			['platform', 'options'],
			['since', 'dateTime'],
			['until', 'dateTime'],
		],
	);
	assert.deepEqual(
		filters.options[0].options.map((o) => o.value),
		['', ...analyticsPlatforms],
	);
});

test('Top Posts uses the server date range and preserves API order, snapshot precision and pending posts', async () => {
	const ctx = context(
		{ ...topPosts, limit: 50, returnAll: true },
		{ items: [{ ...rankedPost, extra: 'unexpected' }, pendingPost] },
	);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(out, [
		{ json: rankedPost, pairedItem: { item: 0 } },
		{ json: pendingPost, pairedItem: { item: 0 } },
	]);
	assert.deepEqual(ctx.requests, [
		{
			method: 'GET',
			url: server + '/v2/analytics',
			json: true,
			qs: { sortBy: 'views_count', limit: 20 },
		},
	]);
});

for (const [i, platform] of analyticsPlatforms.entries()) {
	test(
		'Top Posts filters ' + platform + ' and sends inclusive publication times in UTC',
		async () => {
			const sortBy = Object.values(topRankings)[i % 4],
				limit = i % 2 ? 1 : 100;
			const ctx = context(
				{
					...topPosts,
					sortBy,
					topPostsLimit: limit,
					analyticsFilters: {
						platform,
						since: '2026-12-23T08:00:00+08:00',
						until: '2026-12-31T08:00:00+08:00',
						accountId: 'stale',
						bucket: 'day',
					},
				},
				{ items: [] },
			);
			assert.deepEqual(await node.execute.call(ctx), [[]]);
			assert.deepEqual(ctx.requests[0].qs, {
				platform,
				sortBy,
				limit,
				since: '2026-12-23T00:00:00.000Z',
				until: '2026-12-31T00:00:00.000Z',
			});
		},
	);
}

test('Top Posts accepts equal date boundaries and skips empty filters', async () => {
	const ctx = context(topPosts, ({ qs }) => ({
		items: qs.since ? [rankedPost, pendingPost] : [pendingPost],
	}));
	const read = ctx.getNodeParameter;
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	ctx.getNodeParameter = (k, i, def) =>
		k === 'analyticsFilters'
			? i
				? { since: '', until: '', platform: '' }
				: { since: '2026-12-27T17:00:00+08:00', until: '2026-12-27T09:00:00Z' }
			: read(k, i, def);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(
		out.map((item) => item.pairedItem.item),
		[0, 0, 1],
	);
	assert.deepEqual(ctx.requests[1].qs, { sortBy: 'views_count', limit: 20 });
});
test('Top Posts keeps Twitter fallback metrics and the order supplied by Blotato', async () => {
	const snapshot = {
		fetchedAt: postSnapshot.fetchedAt,
		metrics: { repliesCount: '18', impressionsCount: '112' },
	};
	const first = {
		...rankedPost,
		platform: 'twitter',
		id: 'T1',
		latestMetrics: snapshot,
		metricsHistory: [snapshot],
	};
	const ctx = context({ ...topPosts, sortBy: 'comments_count' }, { items: [first, rankedPost] });
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(
		out.map((item) => item.json),
		[first, rankedPost],
	);
});

for (const [label, params, hint] of [
	['unknown operation', { operation: 'invalid' }, /operation/],
	['invalid rank', { sortBy: 'saves_count' }, /Ranked By/],
	['unsupported platform', { analyticsFilters: { platform: 'linkedin' } }, /platform/],
	['multiple platforms', { analyticsFilters: { platform: ['twitter', 'youtube'] } }, /platform/],
	['invalid date', { analyticsFilters: { since: 'invalid' } }, /Since/],
	[
		'reversed dates',
		{ analyticsFilters: { since: '2026-12-31T00:00Z', until: '2026-12-31T07:59+08:00' } },
		/Since/,
	],
	['malformed filters', { analyticsFilters: [] }, /Filters/],
	...[0, 101, 1.5, true].map((topPostsLimit) => [
		'limit ' + topPostsLimit,
		{ topPostsLimit },
		/Limit/,
	]),
]) {
	test('Top Posts rejects ' + label + ' before calling Blotato', async () => {
		const ctx = context({ ...topPosts, ...params });
		await assert.rejects(node.execute.call(ctx), hint);
		assert.equal(ctx.requests.length, 0);
	});
}
for (const [label, response] of [
	['missing items', {}],
	['missing post ID', { items: [{ ...rankedPost, id: '' }] }],
	['invalid latest metrics', { items: [{ ...rankedPost, latestMetrics: {} }] }],
	['invalid history', { items: [{ ...rankedPost, metricsHistory: [null] }] }],
]) {
	test('Top Posts rejects ' + label, async () => {
		await assert.rejects(node.execute.call(context(topPosts, response)), /invalid/);
	});
}
for (const [status, hint] of [
	[401, /API key/],
	[403, /permission/],
	[422, /Ranked By/],
	[429, /rate limit/],
	[500, /Unable to read/],
]) {
	test(
		'Top Posts handles HTTP ' + status + ' without leaking the request or response',
		async () => {
			const ctx = context(topPosts, () => {
				throw Object.assign(new Error('private-header'), {
					response: { status, data: { message: 'private-url' } },
				});
			});
			ctx.continueOnFail = () => true;
			const [[item]] = await node.execute.call(ctx);
			assert.match(item.json.error, hint);
			assert.doesNotMatch(JSON.stringify(item), /private-header|private-url/);
			assert.equal(item.pairedItem.item, 0);
		},
	);
}

const performanceByPlatform = { resource: 'analytics', operation: 'performanceByPlatform' };
const platformMetrics = {
	engagementsCount: '9007199254740993',
	likesCount: '30',
	commentsCount: '4',
	viewsCount: null,
};
const platformResult = {
	platform: 'bluesky',
	postsCount: 2,
	...platformMetrics,
	buckets: [
		{ start: '2026-12-23T00:00:00Z', ...platformMetrics, engagementsCount: '9007199254740992' },
		{
			start: '2026-12-30T00:00:00Z',
			...platformMetrics,
			engagementsCount: '1',
			likesCount: '0',
			commentsCount: '1',
		},
	],
};

test('Performance by Platform only exposes Time Bucket and publication dates', () => {
	const props = node.description.properties.filter((p) =>
		p.displayOptions?.show?.resource?.includes('analytics'),
	);
	const operation = props.find((p) => p.name === 'operation');
	assert.equal(operation.default, 'topPosts');
	const entry = operation.options.find((o) => o.value === 'performanceByPlatform');
	assert.equal(entry.name, 'Performance by Platform');
	assert.match(entry.description, /24 hours/);
	const fields = props.filter((p) =>
		p.displayOptions.show.operation?.includes('performanceByPlatform'),
	);
	assert.deepEqual(
		fields.map((p) => p.name),
		['bucket', 'platformFilters'],
	);
	const [bucket, filters] = fields;
	assert.equal(bucket.displayName, 'Time Bucket');
	assert.equal(bucket.default, 'hour');
	assert.deepEqual(
		bucket.options.map((o) => [o.name, o.value]),
		[
			['Hour', 'hour'],
			['Day', 'day'],
		],
	);
	assert.deepEqual(
		filters.options.map((o) => [o.name, o.type]),
		[
			['since', 'dateTime'],
			['until', 'dateTime'],
		],
	);
	assert.match(filters.options[0].description, /24 hours/);
	assert.match(
		props.find((p) => p.name === 'analyticsFilters').options.find((o) => o.name === 'since')
			.description,
		/30 days/,
	);
});
test('Performance by Platform leaves default dates to Blotato and ignores stale Top Posts fields', async () => {
	const ctx = context(
		{
			...performanceByPlatform,
			analyticsFilters: { platform: 'twitter', since: '2026-12-01' },
			sortBy: 'views_count',
			topPostsLimit: 20,
			platformFilters: { since: '', until: '', platform: 'twitter', limit: 2 },
		},
		{ items: [] },
	);
	assert.deepEqual(await node.execute.call(ctx), [[]]);
	assert.deepEqual(ctx.requests, [
		{ method: 'GET', url: server + '/v2/analytics/platforms', qs: { bucket: 'hour' }, json: true },
	]);
});
test('Performance by Platform keeps order, sparse intervals, metric precision, null and zero views', async () => {
	const second = {
		platform: 'youtube',
		postsCount: 1,
		...platformMetrics,
		engagementsCount: '40',
		viewsCount: '0',
		buckets: [
			{
				...platformMetrics,
				start: '2026-12-24T00:00:00Z',
				engagementsCount: '40',
				viewsCount: '0',
			},
		],
	};
	const ctx = context(
		{
			...performanceByPlatform,
			bucket: 'day',
			platformFilters: { since: '2026-12-23T08:00:00+08:00', until: '2026-12-31T08:00:00+08:00' },
		},
		{ items: [{ ...platformResult, extra: 'ignored' }, second] },
	);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(ctx.requests[0].qs, {
		bucket: 'day',
		since: '2026-12-23T00:00:00.000Z',
		until: '2026-12-31T00:00:00.000Z',
	});
	assert.deepEqual(out, [
		{ json: platformResult, pairedItem: { item: 0 } },
		{ json: second, pairedItem: { item: 0 } },
	]);
});
test('Performance by Platform keeps dates, buckets and results scoped to each input', async () => {
	const ctx = context(performanceByPlatform, { items: [platformResult] });
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	const read = ctx.getNodeParameter;
	const start = '2026-12-23T00:00:00.000Z';
	ctx.getNodeParameter = (k, i, def) =>
		k === 'platformFilters'
			? i
				? { until: start }
				: { since: start, until: start }
			: k === 'bucket'
				? i
					? 'hour'
					: 'day'
				: read(k, i, def);
	const [out] = await node.execute.call(ctx);
	assert.deepEqual(
		out.map((o) => o.pairedItem.item),
		[0, 1],
	);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[
			{ bucket: 'day', since: start, until: start },
			{ bucket: 'hour', until: start },
		],
	);
});
for (const [label, params, hint] of [
	['unknown bucket', { bucket: 'week' }, /Time Bucket/],
	['invalid date', { platformFilters: { until: 'invalid' } }, /Until/],
	[
		'reversed dates',
		{ platformFilters: { since: '2026-12-31T00:00Z', until: '2026-12-31T07:59+08:00' } },
		/Since/,
	],
	['malformed filters', { platformFilters: [] }, /Filters/],
]) {
	test('Performance by Platform rejects ' + label + ' before calling Blotato', async () => {
		const ctx = context({ ...performanceByPlatform, ...params });
		await assert.rejects(node.execute.call(ctx), hint);
		assert.equal(ctx.requests.length, 0);
	});
}
for (const [label, change] of [
	['missing platform', { platform: undefined }],
	['negative post count', { postsCount: -1 }],
	['fractional post count', { postsCount: 1.5 }],
	['numeric views', { viewsCount: 0 }],
	['missing likes', { likesCount: undefined }],
	['missing bucket list', { buckets: undefined }],
	['empty bucket entry', { buckets: [null] }],
	['invalid bucket start', { buckets: [{ ...platformMetrics, start: 'invalid' }] }],
	['invalid bucket counts', { buckets: [{ ...platformResult.buckets[0], commentsCount: null }] }],
]) {
	test('Performance by Platform rejects ' + label, async () => {
		const ctx = context(performanceByPlatform, { items: [{ ...platformResult, ...change }] });
		await assert.rejects(node.execute.call(ctx), /invalid/);
	});
}
test('Performance by Platform handles a 422 safely and continues with the next input', async () => {
	const ctx = context(performanceByPlatform, () => {
		if (ctx.requests.length === 1)
			throw Object.assign(new Error('private-header'), {
				response: { status: 422, data: { message: 'private-url' } },
			});
		return { items: [platformResult] };
	});
	ctx.continueOnFail = () => true;
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	const [[first, second]] = await node.execute.call(ctx);
	assert.match(first.json.error, /Time Bucket/);
	assert.doesNotMatch(JSON.stringify(first), /private-header|private-url|Ranked By/);
	assert.equal(first.pairedItem.item, 0);
	assert.deepEqual(second, { json: platformResult, pairedItem: { item: 1 } });
});

const summaryAction = { resource: 'analytics', operation: 'getAnalyticsSummary' };
const postLookup = {
	resource: 'analytics',
	operation: 'getPostAnalytics',
	publishedPostId: { mode: 'list', value: '98431' },
};
const balanceAction = { resource: 'billing', operation: 'getCreditBalance' };
const buyAction = { resource: 'billing', operation: 'buyCredits', quantity: 1000 };
const report = {
	publishedCount: 2,
	failedCount: 1,
	metrics: { postsCount: 1, viewsCount: '9007199254740993', likesCount: '3', commentsCount: '0' },
	platforms: [
		{ platform: 'instagram', publishedCount: 2, failedCount: 0 },
		{ platform: 'youtube', publishedCount: 0, failedCount: 1 },
	],
	buckets: [
		{ start: '2026-12-23T00:00:00Z', publishedCount: 2, failedCount: 0 },
		{ start: '2026-12-30T00:00:00Z', publishedCount: 0, failedCount: 1 },
	],
};
const postReport = {
	publishedPostId: '98431',
	platform: 'instagram',
	lastFetchedAt: postSnapshot.fetchedAt,
	lastError: null,
	metrics: postSnapshot.metrics,
	history: rankedPost.metricsHistory,
};
const creditSample = {
	creditsRemaining: 0,
	accountEmail: 'integrations@example.invalid',
	purchaseQuantityRange: { min: 1000, max: 10000 },
	pricePer1000CreditsUsd: 6.5,
};
const checkoutSample = { checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_sample' };
test('Analytics and Credit expose the reviewed operations and isolate their fields', () => {
	const props = (resource) =>
		node.description.properties.filter((p) => p.displayOptions?.show?.resource?.includes(resource));
	const visible = (action) =>
		props(action.resource).filter((p) =>
			p.displayOptions.show.operation?.includes(action.operation),
		);
	const operations = (resource) => props(resource).find((p) => p.name === 'operation');
	assert.deepEqual(
		operations('analytics').options.map((o) => o.name),
		['Get Analytics Summary', 'Get Post Analytics', 'Performance by Platform', 'Top Posts'],
	);
	assert.equal(operations('analytics').default, 'topPosts');
	assert.deepEqual(
		visible(summaryAction).map((p) => p.name),
		['bucket', 'summaryFilters'],
	);
	assert.match(visible(summaryAction)[1].options[0].description, /30 days/);
	assert.deepEqual(
		visible(postLookup).map((p) => p.name),
		['publishedPostId'],
	);
	const [id] = visible(postLookup);
	assert.ok(id.required);
	assert.deepEqual(
		id.modes.map((m) => m.name),
		['list', 'id'],
	);
	assert.equal(id.modes[0].typeOptions.searchListMethod, 'getPublishedPosts');
	const resource = node.description.properties.find((p) => p.name === 'resource');
	assert.equal(resource.options.find((o) => o.value === 'billing').name, 'Billing');
	assert.equal(operations('billing').default, 'getCreditBalance');
	assert.deepEqual(
		operations('billing').options.map((o) => o.name),
		['Buy Credits', 'Get Credit Balance'],
	);
	assert.deepEqual(visible(balanceAction), []);
	const [notice, quantity, options] = visible(buyAction);
	assert.match(notice.displayName, /account email.*checkout/);
	assert.deepEqual(quantity.typeOptions, { minValue: 1000, maxValue: 10000 });
	assert.equal(options.options[0].name, 'referral');
});

test('Summary returns one report with sparse intervals, exact strings and both kinds of post count', async () => {
	const ctx = context(
		{
			...summaryAction,
			platformFilters: { since: 'invalid' },
			analyticsFilters: { platform: 'instagram' },
			topPostsLimit: 1,
		},
		{ ...report, extra: 'private' },
	);
	assert.deepEqual(await node.execute.call(ctx), [[{ json: report, pairedItem: { item: 0 } }]]);
	assert.deepEqual(ctx.requests, [
		{ url: server + '/v2/analytics/summary', method: 'GET', qs: { bucket: 'hour' }, json: true },
	]);
});
test('Summary preserves failed and empty periods when metrics are unavailable', async () => {
	const empty = { publishedCount: 0, failedCount: 0, metrics: null, platforms: [], buckets: [] };
	const failed = {
		...empty,
		failedCount: 1,
		platforms: report.platforms.slice(1),
		buckets: report.buckets.slice(1),
	};
	const ctx = context(summaryAction, ({ qs }) => (qs.bucket === 'day' ? failed : empty));
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	const read = ctx.getNodeParameter;
	ctx.getNodeParameter = (k, i, def) =>
		k === 'bucket'
			? i
				? 'hour'
				: 'day'
			: k === 'summaryFilters'
				? i
					? {}
					: {
							since: '2026-12-23T08:00:00+08:00',
							until: '2026-12-31T08:00:00+08:00',
							platform: 'twitter',
						}
				: read(k, i, def);
	assert.deepEqual(await node.execute.call(ctx), [
		[
			{ json: failed, pairedItem: { item: 0 } },
			{ json: empty, pairedItem: { item: 1 } },
		],
	]);
	assert.deepEqual(
		ctx.requests.map((r) => r.qs),
		[
			{ bucket: 'day', since: '2026-12-23T00:00:00.000Z', until: '2026-12-31T00:00:00.000Z' },
			{ bucket: 'hour' },
		],
	);
});
test('Summary allows equal boundaries', async () => {
	const date = '2026-12-29T00:00:00.000Z';
	const ctx = context({ ...summaryAction, summaryFilters: { since: date, until: date } }, report);
	await node.execute.call(ctx);
	assert.deepEqual(ctx.requests[0].qs, { bucket: 'hour', since: date, until: date });
});
test('Get Post Analytics reads the selected published post without query parameters', async () => {
	const ctx = context(
		{ ...postLookup, bucket: 'hour', summaryFilters: { since: 'invalid' } },
		{ ...postReport, extra: 'private' },
	);
	const [[item]] = await node.execute.call(ctx);
	assert.deepEqual(item.json, postReport);
	assert.equal(ctx.requests[0].method, 'GET');
	assert.equal(ctx.requests[0].url, server + '/v2/posts/98431/analytics');
	assert.equal(ctx.requests[0].qs, undefined);
});
test('Get Post Analytics distinguishes pending and empty snapshots and retains collection errors', async () => {
	const pending = {
		...postReport,
		metrics: null,
		lastFetchedAt: null,
		lastError: 'Analytics pending',
		history: [],
	};
	const empty = {
		...postReport,
		publishedPostId: 'a /?#',
		metrics: {},
		history: [{ fetchedAt: postReport.lastFetchedAt, metrics: {} }],
	};
	const ctx = context(postLookup, ({ url }) => (url.includes('/98431/') ? pending : empty));
	ctx.getInputData = () => [{ json: {} }, { json: {} }];
	const read = ctx.getNodeParameter;
	ctx.getNodeParameter = (k, i, d) =>
		k === 'publishedPostId' ? { mode: 'id', value: i ? 'a /?#' : 98431 } : read(k, i, d);
	assert.deepEqual(await node.execute.call(ctx), [
		[
			{ json: pending, pairedItem: { item: 0 } },
			{ json: empty, pairedItem: { item: 1 } },
		],
	]);
	assert.equal(ctx.requests[1].url, server + '/v2/posts/a%20%2F%3F%23/analytics');
});

test('Get Credit Balance returns current account and pricing with no purchase request', async () => {
	const ctx = context(
		{ ...balanceAction, quantity: 1000 },
		{ ...creditSample, private: 'ignored' },
	);
	assert.deepEqual(await node.execute.call(ctx), [
		[{ json: creditSample, pairedItem: { item: 0 } }],
	]);
	assert.deepEqual(ctx.requests, [{ method: 'GET', url: server + '/v2/credits', json: true }]);
});
for (const [quantity, referral, body] of [
	[1000, undefined, { quantity: 1000 }],
	[10000, ' TEST ', { quantity: 10000, referral: 'TEST' }],
	[1501, ' ', { quantity: 1501 }],
]) {
	test('Buy Credits requests a link only for ' + quantity + ' credits', async () => {
		const ctx = context(
			{ ...buyAction, quantity, creditOptions: { referral, accountEmail: 'ignored' } },
			{ ...checkoutSample, private: 'ignored' },
		);
		assert.deepEqual(await node.execute.call(ctx), [
			[{ json: checkoutSample, pairedItem: { item: 0 } }],
		]);
		assert.deepEqual(ctx.requests, [
			{ method: 'POST', url: server + '/v2/credits', body, json: true },
		]);
	});
}
for (const [label, action, hint] of [
	['invalid grouping', { ...summaryAction, bucket: 'week' }, /Time Bucket/],
	[
		'reversed summary dates',
		{ ...summaryAction, summaryFilters: { since: '2026-12-31', until: '2026-12-20' } },
		/Since/,
	],
	['invalid summary date', { ...summaryAction, summaryFilters: { until: 'invalid' } }, /Until/],
	...[' ', '.', '..'].map((id) => [
		'invalid post ' + JSON.stringify(id),
		{ ...postLookup, publishedPostId: { value: id } },
		/published post/,
	]),
	['invalid credits action', { ...balanceAction, operation: 'pay' }, /valid credits/],
	...[999, 10001, 1000.5, '1000', null].map((quantity) => [
		'invalid quantity ' + quantity,
		{ ...buyAction, quantity },
		/Quantity/,
	]),
	['invalid referral', { ...buyAction, creditOptions: { referral: 22 } }, /referral/],
]) {
	test('Rejects ' + label + ' before calling Blotato', async () => {
		const ctx = context(action);
		await assert.rejects(node.execute.call(ctx), hint);
		assert.equal(ctx.requests.length, 0);
	});
}
for (const [label, action, response] of [
	['negative count', summaryAction, { ...report, publishedCount: -1 }],
	['invalid metrics', summaryAction, { ...report, metrics: {} }],
	['missing totals', summaryAction, { ...report, metrics: undefined }],
	['missing breakdown', summaryAction, { ...report, platforms: undefined }],
	['bad platform', summaryAction, { ...report, platforms: [null] }],
	['bad interval', summaryAction, { ...report, buckets: [{ start: 'bad' }] }],
	['wrong post', postLookup, { ...postReport, publishedPostId: '123' }],
	['submission status', postLookup, { postSubmissionId: '98431', status: 'published' }],
	['bad history', postLookup, { ...postReport, history: [null] }],
	['bad metrics', postLookup, { ...postReport, metrics: [] }],
	['missing account', balanceAction, { ...creditSample, accountEmail: '' }],
	['missing price', balanceAction, { ...creditSample, pricePer1000CreditsUsd: null }],
	['bad limits', balanceAction, { ...creditSample, purchaseQuantityRange: { min: 5, max: 2 } }],
	...[
		'',
		'http://checkout.stripe.com/c/pay',
		'https://checkout.stripe.com.invalid/pay',
		'https://user@checkout.stripe.com/pay',
		'blob:https://checkout.stripe.com/test',
	].map((checkoutUrl) => ['bad checkout ' + checkoutUrl, buyAction, { checkoutUrl }]),
]) {
	test('Rejects ' + label + ' in the API response', async () => {
		await assert.rejects(
			node.execute.call(context(action, response)),
			/invalid|valid analytics|valid Stripe/,
		);
	});
}
for (const [action, status, hint] of [
	[summaryAction, 422, /Time Bucket/],
	[postLookup, 404, /published post ID/],
	[balanceAction, 401, /API key/],
	[balanceAction, 403, /permission/],
	[buyAction, 400, /Quantity/],
	[buyAction, 429, /10 requests/],
	[buyAction, 500, /checkout link/],
]) {
	test(
		action.operation + ' handles HTTP ' + status + ' without exposing private data',
		async () => {
			const ctx = context(action, () => {
				throw Object.assign(new Error('private-header'), {
					response: { status, data: { message: 'private-url' } },
				});
			});
			ctx.continueOnFail = () => true;
			const [[item]] = await node.execute.call(ctx);
			assert.match(item.json.error, hint);
			assert.doesNotMatch(JSON.stringify(item), /private-header|private-url/);
			assert.equal(item.pairedItem.item, 0);
			assert.equal(ctx.requests.length, 1);
		},
	);
}
