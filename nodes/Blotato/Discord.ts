import type { IExecuteFunctions } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

type Message = { text: string; mediaUrls: string[] };
type Channel = { id: string; kind: string };

export async function discordTarget(
	this: IExecuteFunctions,
	itemIndex: number,
	accountId: string,
	content: Message & { additionalPosts?: Message[] },
	forumsByAccount: Map<string, Set<string>>,
) {
	const invalid = (message: string) =>
		new NodeOperationError(this.getNode(), message, { itemIndex });
	const channel = this.getNodeParameter('discordChannelId', itemIndex, '') as
		| string
		| { value: string };
	const id = typeof channel === 'string' ? channel : channel?.value;
	if (typeof id !== 'string' || !/^\d+$/.test(id.trim())) {
		throw invalid('Select a connected Discord channel or enter its ID as a string of digits.');
	}
	const channelId = id.trim();
	const input = this.getNodeParameter('discordTitle', itemIndex, '');
	if (typeof input !== 'string' || input.trim().length > 100) {
		throw invalid('Use a Discord forum or thread title of up to 100 characters.');
	}
	const title = input.trim();

	for (const [index, message] of [content, ...(content.additionalPosts ?? [])].entries()) {
		const label = index ? `Discord reply ${index}` : 'Discord post';
		const { text, mediaUrls } = message;
		if (typeof text !== 'string' || (!text.trim() && !mediaUrls.length)) {
			throw invalid(`${label} needs text or at least one image or video.`);
		}
		if (text.length > 2000) {
			throw invalid(`${label} exceeds the 2,000-character limit.`);
		}
		if (mediaUrls.length > 10) {
			throw invalid(`${label} can have at most 10 images and videos combined.`);
		}
		if (
			mediaUrls.some(
				(url) => typeof url !== 'string' || !/^https?:\/\//i.test(url) || !URL.canParse(url),
			)
		) {
			throw invalid(`${label} needs a public HTTP or HTTPS URL for each attachment.`);
		}
	}

	// Subaccounts omit channel type. Only untitled posts need the extra lookup.
	if (!title) {
		let forums = forumsByAccount.get(accountId);
		if (!forums) {
			const { server } = await this.getCredentials('blotatoApi');
			try {
				const { items }: { items: Channel[] } =
					await this.helpers.httpRequestWithAuthentication.call(this, 'blotatoApi', {
						method: 'GET',
						url: `${server}/v2/integrations/oauth2/discord/channels`,
						qs: { accountId },
					});
				forums = new Set(items.filter((c) => c.kind === 'forum').map((c) => c.id));
				forumsByAccount.set(accountId, forums);
			} catch (error) {
				throw new NodeApiError(this.getNode(), error, { itemIndex });
			}
		}
		if (forums.has(channelId)) {
			throw invalid('Enter a Forum or Thread Title to post in a Discord forum channel.');
		}
	}
	return { targetType: 'discord', channelId, ...(title && { title }) };
}
