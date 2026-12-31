import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { locatorId } from './Accounts';
import { inboxItem } from './InboxRead';
import { getPublishedPost } from './PostRead';

async function destination(ctx: IExecuteFunctions, index: number, reply: boolean) {
	if (!reply) {
		const postId = locatorId(ctx.getNodeParameter('publishedPostId', index, ''));
		const post = await getPublishedPost(ctx, postId);
		return { platform: post.platform, postId };
	}

	const parentCommentId = locatorId(ctx.getNodeParameter('parentCommentId', index, ''));
	if (!parentCommentId) throw new Error('Select a Parent Comment or enter its Blotato comment ID.');
	const parent = await inboxItem(ctx, 'comment', parentCommentId);
	if (parent.parentCommentId !== null || parent.status !== 'posted')
		throw new Error('Choose a posted top-level comment. Replies to replies are unsupported.');

	const options = ctx.getNodeParameter('commentOptions', index, {}) as IDataObject;
	const supplied = locatorId(options.publishedPostId);
	const linked = locatorId(parent.postId);
	if (linked && supplied && supplied !== linked)
		throw new Error(
			'The selected post does not match the parent comment. Check Options → Published Post.',
		);
	if (!linked) {
		if (!supplied)
			throw new Error(
				'The parent comment has no post ID. Choose its post under Options → Published Post.',
			);
		const post = await getPublishedPost(ctx, supplied);
		if (post.platform !== parent.platform)
			throw new Error('Choose a published post on the same platform as the parent comment.');
	}
	return { platform: parent.platform, postId: linked || supplied, parentCommentId };
}

const unconfirmed =
	'Posting is unconfirmed. Check Comment → Get Many before retrying to avoid duplicates.';

export async function writeComment(
	this: IExecuteFunctions,
	operation: 'create' | 'reply',
	index: number,
): Promise<IDataObject> {
	let posting = false;
	try {
		const text = this.getNodeParameter('commentText', index, '');
		if (typeof text !== 'string' || !text.trim()) throw new Error('Enter comment text.');
		const { platform, ...target } = await destination(this, index, operation === 'reply');
		if (platform !== 'instagram' && platform !== 'facebook')
			throw new Error('Choose an Instagram or Facebook Page post.');
		const max = platform === 'instagram' ? 2200 : 8000;
		if (Array.from(text).length > max)
			throw new Error(`Comment text must be at most ${max} characters.`);
		if (operation === 'reply' && platform === 'facebook' && Buffer.byteLength(text, 'utf8') > 8000)
			throw new Error('Facebook replies must fit within 8,000 UTF-8 bytes. Shorten the reply.');

		const { server } = await this.getCredentials('blotatoApi');
		posting = true;
		const result = await this.helpers.httpRequestWithAuthentication.call(this, 'blotatoApi', {
			method: 'POST',
			url: server + '/v2/comments',
			body: { ...target, text },
			json: true,
		});
		posting = false;
		if (!result?.id || !result.status) throw new Error(unconfirmed);
		return result;
	} catch (error) {
		const data = error.response?.data ?? error.cause?.response?.data ?? error;
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			401: 'Check your Blotato API key.',
			403: 'Check comment permissions and reconnect the account in Blotato.',
			404: 'Check the published post ID, parent comment and whether comments are enabled.',
			422: 'Check the text length and that the parent is a posted top-level comment on this post.',
			429: posting
				? 'Wait before posting again. Blotato allows 30 comment requests per minute.'
				: 'Wait before retrying the lookup.',
			20101: 'Your monthly active contact limit was reached. Check your plan in Blotato Billing.',
			20200: 'Choose an Instagram or Facebook Page post.',
			20203: 'Reconnect Instagram in Blotato and grant comment permissions.',
		};
		const hint =
			posting && (!status || status >= 500)
				? unconfirmed
				: hints[Number(data.code)] || data.action || hints[status];
		const message = [data.message || error.message, hint].filter(Boolean).join(' ');
		if (this.continueOnFail()) return { error: message };
		throw new NodeOperationError(this.getNode(), message, { itemIndex: index });
	}
}
