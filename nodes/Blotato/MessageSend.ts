import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeListSearchResult,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { locatorId } from './Accounts';

type Context = IExecuteFunctions | ILoadOptionsFunctions;
type Option = { type?: string; title: string; url?: string; payload?: string };
type Options = {
	buttons?: { button?: Option[] };
	quickReplies?: { reply?: Option[] };
	responseType?: string;
	tag?: string;
};
const week = 7 * 24 * 60 * 60 * 1000;

async function request(ctx: Context, path: string, qs?: IDataObject, body?: IDataObject) {
	const { server } = await ctx.getCredentials('blotatoApi');
	try {
		return await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			url: server + '/v2/' + path,
			method: body ? 'POST' : 'GET',
			json: true,
			arrayFormat: 'repeat',
			...(body ? { body } : { qs }),
		});
	} catch (error) {
		const data = error.response?.data ?? error.cause?.response?.data ?? error;
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			401: 'Check your Blotato API key.',
			403: 'Check messaging permissions and reconnect the account in Blotato.',
			404: 'Check the selected account and the Blotato message or comment ID.',
			422: 'Check the recipient, message length and reply window. A comment can receive only one private reply.',
			429: body
				? 'Wait before sending again. Blotato allows 30 sends per minute.'
				: 'Wait before retrying the lookup.',
		};
		const hint =
			Number(data.code) === 20101
				? 'The active contact limit has been reached. Check your plan in Blotato Billing.'
				: body && (!status || status >= 500)
					? 'Delivery is unconfirmed. Check Message → Get Many before retrying to avoid a duplicate.'
					: data.action || hints[status];
		const message = [data.message || error.message, hint].filter(Boolean).join(' ');
		throw new NodeOperationError(
			ctx.getNode(),
			message || 'Blotato could not process the request.',
		);
	}
}

function sourceId(value: unknown, label: string) {
	const id = locatorId(value);
	if (!id || id === '.' || id === '..') throw new Error(`Select a valid ${label} or enter its ID.`);
	return id;
}

function checkedText(value: unknown, label: string, max: number) {
	if (typeof value !== 'string' || !value.trim() || Array.from(value).length > max)
		throw new Error(`${label} must contain 1 to ${max} characters.`);
	return value;
}

function messageTarget(platform: string, text: string, options: Options, comment: boolean) {
	if (platform !== 'facebook' && platform !== 'instagram')
		throw new Error('Choose Instagram or Facebook.');
	const target: IDataObject = { targetType: platform };
	const buttons = options.buttons?.button;
	const replies = options.quickReplies?.reply;
	if (options.buttons && options.quickReplies)
		throw new Error('Choose buttons or quick replies, not both.');
	checkedText(text, 'Message text', buttons ? 640 : platform === 'instagram' ? 1000 : 2000);
	if (options.buttons) {
		if (!Array.isArray(buttons) || !buttons.length || buttons.length > 3)
			throw new Error('Add 1 to 3 buttons.');
		target.attachment = {
			type: 'button',
			buttons: buttons.map((item) => {
				const title = checkedText(item.title, 'Button title', 20);
				const type = item.type;
				if (type === 'postback')
					return { type, title, payload: checkedText(item.payload, 'Button payload', 1000) };
				if (type !== 'web_url' || !item.url?.startsWith('https://') || !URL.canParse(item.url))
					throw new Error('Use an HTTPS URL for each link button.');
				return { type, title, url: item.url };
			}),
		};
	}
	if (options.quickReplies) {
		if (!Array.isArray(replies) || !replies.length || replies.length > 13)
			throw new Error('Add 1 to 13 quick replies.');
		target.quickReplies = replies.map((item) => ({
			title: checkedText(item.title, 'Quick reply title', 20),
			payload: checkedText(item.payload, 'Quick reply payload', 1000),
		}));
	}
	if (!comment) {
		const type = options.responseType ?? 'RESPONSE';
		if (!['RESPONSE', 'UPDATE', 'MESSAGE_TAG'].includes(type))
			throw new Error('Choose a valid response type.');
		target.responseType = type;
		if (type === 'MESSAGE_TAG') {
			if (!options.tag?.trim()) throw new Error('Enter an approved tag for Message Tag.');
			target.tag = options.tag.trim();
		}
	}
	return target;
}

function matchesPage(message: IDataObject, pageId: unknown) {
	return !pageId || !message.recipientId || message.recipientId === pageId;
}

export async function getReplySources(
	this: ILoadOptionsFunctions,
	_filter?: string,
	cursor?: string,
): Promise<INodeListSearchResult> {
	const accountId = locatorId(this.getNodeParameter('accountId', ''));
	const platform = this.getNodeParameter('platform', '');
	if (!accountId || (platform !== 'facebook' && platform !== 'instagram')) return { results: [] };
	const comment = this.getNodeParameter('sendTo', '') === 'comment';
	const pageId =
		platform === 'facebook' && !comment
			? locatorId(this.getNodeParameter('facebookPageId', ''))
			: '';
	const qs: IDataObject = { accountId, platform, limit: 50, ...(cursor && { cursor }) };
	if (comment) qs.since = new Date(Date.now() - week).toISOString();
	const { items, cursor: next } = await request(this, comment ? 'comments' : 'messages', qs);
	const results = items
		.filter(
			(item: IDataObject) =>
				item.platform === platform &&
				(comment
					? item.isAuthor === false && item.authorId && item.accountId === accountId
					: item.direction === 'incoming' &&
						item.senderId &&
						item.conversationId &&
						matchesPage(item, pageId)),
		)
		.map((item: IDataObject) => ({ name: [item.createdAt, item.id].join(' · '), value: item.id }));
	return { results, paginationToken: next };
}

async function resolveRecipient(
	ctx: IExecuteFunctions,
	index: number,
	accountId: string,
	target: IDataObject,
	mode: string,
) {
	if (mode === 'recipient') {
		const recipient = locatorId(ctx.getNodeParameter('recipientId', index, ''));
		if (!recipient || /[\s@]/.test(recipient))
			throw new Error('Enter the platform user ID of an existing contact.');
		return recipient;
	}
	if (mode === 'comment') {
		const id = sourceId(ctx.getNodeParameter('commentId', index, ''), 'comment');
		const comment = await request(ctx, 'comments/' + encodeURIComponent(id));
		if (
			comment?.id !== id ||
			comment.accountId !== accountId ||
			comment.platform !== target.targetType
		)
			throw new Error('Select a comment from the chosen account and platform.');
		if (comment.isAuthor !== false || !comment.authorId)
			throw new Error('Choose a comment from another person with an author ID.');
		if (!(Date.parse(comment.createdAt) > Date.now() - week))
			throw new Error('Choose a comment from the last 7 days.');
		target.commentId = id;
		return comment.authorId;
	}
	if (mode !== 'sender') throw new Error('Choose a recipient source.');
	const id = sourceId(ctx.getNodeParameter('incomingMessageId', index, ''), 'message');
	const message = await request(ctx, 'messages/' + encodeURIComponent(id));
	if (
		message?.id !== id ||
		message.platform !== target.targetType ||
		message.direction !== 'incoming' ||
		!message.senderId
	)
		throw new Error('Choose an incoming message with a sender ID on the selected platform.');
	if (!matchesPage(message, target.pageId))
		throw new Error('Choose a message received by the selected Facebook Page.');
	const threadId = sourceId(message.conversationId, 'conversation');
	const thread = await request(ctx, 'conversations/' + encodeURIComponent(threadId));
	if (
		thread?.id !== threadId ||
		thread.accountId !== accountId ||
		thread.platform !== target.targetType
	)
		throw new Error('Choose a message from the selected account.');
	// An older message can have a newer inbound reply. Blotato checks the current window.
	return message.senderId;
}

export async function sendMessage(this: IExecuteFunctions, index: number): Promise<IDataObject> {
	try {
		const platform = this.getNodeParameter('platform', index) as string;
		const accountId = sourceId(this.getNodeParameter('accountId', index), 'account');
		const mode = this.getNodeParameter('sendTo', index, 'sender') as string;
		const text = this.getNodeParameter('messageText', index, '') as string;
		const options = this.getNodeParameter('messageOptions', index, {}) as Options;
		const target = messageTarget(platform, text, options, mode === 'comment');
		if (platform === 'facebook') {
			const pageId = locatorId(this.getNodeParameter('facebookPageId', index, ''));
			if (!/^\d+$/.test(pageId)) throw new Error('Select a Facebook Page or enter its numeric ID.');
			const pages = await request(
				this,
				'users/me/accounts/' + encodeURIComponent(accountId) + '/subaccounts',
				{ platform },
			);
			if (
				!pages.items?.some(
					(page: IDataObject) => page.id === pageId && page.accountId === accountId,
				)
			)
				throw new Error('Choose a Facebook Page connected to the selected account.');
			target.pageId = pageId;
		}
		const recipientId = await resolveRecipient(this, index, accountId, target, mode);
		const result = await request(this, 'messages', undefined, {
			accountId,
			target,
			recipientId,
			text,
		});
		if (!result?.id || !result.status)
			throw new Error('Delivery is unconfirmed. Check Message → Get Many before retrying.');
		return result;
	} catch (error) {
		if (this.continueOnFail()) return { error: error.message };
		throw new NodeOperationError(this.getNode(), error.message, { itemIndex: index });
	}
}
