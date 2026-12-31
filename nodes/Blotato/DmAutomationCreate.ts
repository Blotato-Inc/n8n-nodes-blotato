import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { locatorId } from './Accounts';

type Step = {
	settings?: {
		message?: string;
		buttonTitle?: string;
		delayMinutes?: number;
		method?: string;
		url?: string;
	};
};
export type Options = {
	buttons?: { button?: { title: string; url: string }[] };
	openingDm?: Step;
	followGate?: Step;
	emailGate?: string;
	followUp?: Step;
	webhook?: Step;
};

export function text(value: unknown, label: string, max: number): string {
	if (typeof value !== 'string' || !value.trim() || Array.from(value.trim()).length > max)
		throw new Error(label + ' must contain 1 to ' + max + ' characters.');
	return value.trim();
}

function url(value: unknown, label: string): string {
	if (typeof value === 'string' && /^https?:\/\/[^\s/]+/i.test(value.trim())) {
		try {
			const parsed = new URL(value.trim());
			if (!parsed.username && !parsed.password) return value.trim();
		} catch {
			/* Report the field without echoing the URL. */
		}
	}
	throw new Error('Use an HTTP or HTTPS URL without credentials for ' + label + '.');
}

export function keywordList(raw: unknown, mode: string, kind: string) {
	const keywords =
		typeof raw === 'string'
			? raw
					.split(/\r?\n/)
					.map((k) => k.trim())
					.filter(Boolean)
			: [];
	if (mode !== 'all' && !keywords.length)
		throw new Error('Enter ' + kind + ' keywords or explicitly choose Match All.');
	return keywords;
}

function trigger(ctx: IExecuteFunctions, index: number, kind: 'comment' | 'message'): IDataObject {
	const mode = String(ctx.getNodeParameter(kind + 'Match', index, 'starts_or_ends_with'));
	if (!['all', 'exact', 'contains', 'starts_or_ends_with'].includes(mode))
		throw new Error('Choose a valid match mode.');
	const raw = mode === 'all' ? '' : ctx.getNodeParameter(kind + 'Keywords', index, '');
	const keywords = keywordList(raw, mode, kind);
	const rule: IDataObject = {
		type: kind + '-received',
		keywords,
		...(mode !== 'all' && { matchMode: mode }),
	};
	if (kind === 'comment') {
		const watch = ctx.getNodeParameter('dmWatch', index, 'one');
		if (watch === 'all') rule.postId = null;
		else {
			const postId = locatorId(ctx.getNodeParameter('dmPostId', index, ''));
			if (watch !== 'one' || !postId)
				throw new Error(
					'Choose a post, enter its tracked Blotato post ID or explicitly select On Any Post or Reel.',
				);
			rule.postId = postId;
		}
	}
	return rule;
}

function reply(
	ctx: IExecuteFunctions,
	index: number,
	instagram: boolean,
): IDataObject | null | undefined {
	const mode = ctx.getNodeParameter('publicReply', index, 'off');
	if (mode === 'off') return null;
	// Blotato enables its standard replies only when this property is absent.
	if (mode === 'default') return undefined;
	if (mode !== 'custom') throw new Error('Choose a valid public reply setting.');
	return publicReplies(ctx.getNodeParameter('replyVariants', index, {}), instagram);
}
export function publicReplies(input: unknown, instagram: boolean) {
	const rows = (input as { reply?: { text: string }[] })?.reply;
	if (!Array.isArray(rows) || rows.length < 3 || rows.length > 6)
		throw new Error('Add 3 to 6 public reply variants.');
	const max = instagram ? 2200 : 8000;
	return {
		variants: rows.map((row) => {
			const value = text(row?.text, 'Public reply', max);
			if (!value.split('{{mention}}').join('').trim())
				throw new Error('Add text besides the mention to each public reply.');
			if (Array.from(value.split('{{mention}}').join('x'.repeat(31))).length > max)
				throw new Error(
					'Public replies must fit within ' + max + ' characters counting 31 per mention.',
				);
			return { text: value };
		}),
	};
}

function draft(ctx: IExecuteFunctions, index: number): IDataObject {
	const platform = ctx.getNodeParameter('platform', index);
	if (platform !== 'instagram' && platform !== 'facebook')
		throw new Error('Choose Instagram or Facebook.');
	const accountId = locatorId(ctx.getNodeParameter('accountId', index, ''));
	if (!/^[1-9]\d*$/.test(accountId))
		throw new Error('Choose a connected account or enter its numeric ID.');
	const target: IDataObject = { targetType: platform };
	if (platform === 'facebook') {
		const pageId = locatorId(ctx.getNodeParameter('facebookPageId', index, ''));
		if (!/^\d+$/.test(pageId)) throw new Error('Choose a Facebook Page or enter its numeric ID.');
		target.pageId = pageId;
	}
	const choice = String(ctx.getNodeParameter('dmTrigger', index, 'comment'));
	if (!['comment', 'message', 'both', 'none'].includes(choice))
		throw new Error('Choose a valid automation trigger.');
	const comments = choice === 'comment' || choice === 'both';
	const triggers: IDataObject[] = [];
	if (comments) triggers.push(trigger(ctx, index, 'comment'));
	if (choice === 'message' || choice === 'both') triggers.push(trigger(ctx, index, 'message'));
	const options = ctx.getNodeParameter('dmOptions', index, {}) as Options;
	const commentReply = comments ? reply(ctx, index, platform === 'instagram') : null;
	// Only build selected fields. An expression or agent cannot enable a new automation.
	const body: IDataObject = {
		name: text(ctx.getNodeParameter('automationName', index, ''), 'Name', 60),
		platform,
		accountId,
		target,
		triggers,
		isActive: false,
		dmMessage: text(ctx.getNodeParameter('dmMessage', index, ''), 'Message', 640),
		buttons: [],
		...automationOptions(options, platform === 'instagram', comments),
		...(commentReply !== undefined && { commentReply }),
	};
	return body;
}

export function automationOptions(
	options: Options,
	instagram: boolean,
	comments: boolean,
	existingOpening = false,
): IDataObject {
	const body: IDataObject = {};
	if (options.buttons !== undefined) {
		const buttons = options.buttons?.button ?? [];
		if (!Array.isArray(buttons) || buttons.length > 3) throw new Error('Add up to 3 link buttons.');
		body.buttons = buttons.map((b) => ({
			type: 'url',
			title: text(b?.title, 'Button label', 20),
			url: url(b?.url, 'each button'),
		}));
	}
	for (const key of ['openingDm', 'followGate'] as const) {
		const opening = key === 'openingDm';
		if (!options[key] || (opening ? !comments : !instagram)) continue;
		const step = options[key]?.settings;
		body[key] = {
			message: text(step?.message, opening ? 'Send an Opening DM' : 'Ask for a Follow', 640),
			buttonTitle: text(
				step?.buttonTitle ?? (opening ? 'SEND' : "I'm following"),
				'Button label',
				20,
			),
		};
	}
	if (options.emailGate !== undefined)
		body.emailGate = { message: text(options.emailGate, 'Ask for an Email Address', 640) };
	if (options.followUp) {
		if (comments && !body.openingDm && !existingOpening)
			throw new Error('Select Send an Opening DM before using Send a Follow-Up with comments.');
		const follow = options.followUp.settings;
		const delay = follow?.delayMinutes;
		if (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 1 || delay > 1380)
			throw new Error('Enter a follow-up delay of 1 to 1380 whole minutes.');
		body.followUp = {
			message: text(follow?.message, 'Follow-up message', 640),
			delayMinutes: delay,
		};
	}
	if (options.webhook) {
		const hook = options.webhook.settings;
		const method = hook?.method ?? 'POST';
		if (!['DELETE', 'GET', 'PATCH', 'POST', 'PUT'].includes(method))
			throw new Error('Choose a valid webhook method.');
		body.webhook = { method, url: url(text(hook?.url, 'Webhook URL', 2048), 'the webhook') };
	}
	return body;
}

export async function createDraft(ctx: IExecuteFunctions, index: number): Promise<IDataObject> {
	const body = draft(ctx, index);
	const { server } = await ctx.getCredentials('blotatoApi');
	const uncertain =
		'Creation is unconfirmed. Check DM Automation → Get Many before retrying to avoid a duplicate.';
	let result;
	try {
		result = await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			method: 'POST',
			url: server + '/v2/dm-automations',
			body,
			json: true,
		});
	} catch (error) {
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			400: 'Check the trigger, messages and public reply variants.',
			401: 'Check your Blotato API key.',
			403: 'Check DM automation access and reconnect the account with messaging permissions.',
			404: 'Check the connected account, Facebook Page and tracked Blotato post ID.',
			422: 'Check the triggers, account, tracked post ID and optional steps. A comment follow-up needs an opening DM.',
			429: 'Blotato rate limit reached. Wait before creating another draft.',
		};
		throw new NodeOperationError(ctx.getNode(), hints[status] ?? uncertain);
	}
	const flow = result?.flow;
	if (flow?.isActive === true)
		throw new Error(
			'Blotato returned an active automation. Check it in Blotato immediately before retrying.',
		);
	if (
		!flow?.id ||
		flow.isActive !== false ||
		flow.platform !== body.platform ||
		flow.accountId !== body.accountId ||
		!Array.isArray(flow.triggers) ||
		typeof flow.name !== 'string'
	)
		throw new Error(uncertain);
	return flow;
}
