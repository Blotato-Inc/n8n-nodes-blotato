import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionType, NodeOperationError } from 'n8n-workflow';
import { accountField, facebookPageField, locatorId } from './Accounts';
import { inboxPage } from './InboxRead';
import { publishedPostField } from './PostDescription';
import { getPublishedPosts } from './PostRead';
import { getAccounts, getSubaccounts } from './SearchFunctions';

// Re-read this recent interval to catch late arrivals. Never go back before activation.
const overlapMs = 5 * 60 * 1000;
type Checkpoint = { scope: string; since: number; seen: [string, number][] };

export class BlotatoTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Blotato Trigger',
		name: 'blotatoTrigger',
		icon: { light: 'file:blotato.svg', dark: 'file:blotato.svg' },
		subtitle: '={{$parameter["platform"] === "facebook" ? "Facebook" : "Instagram"}}',
		group: ['trigger'],
		version: 1,
		description:
			'Start a workflow when a new Instagram or Facebook message or audience comment arrives',
		defaults: { name: 'Blotato Trigger' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionType.Main],
		credentials: [{ name: 'blotatoApi', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'New Comment',
						value: 'newComment',
						description: 'An audience member comments on a post',
					},
					{
						name: 'New Message',
						value: 'newMessage',
						description: 'An incoming direct message is received',
					},
				],
				default: 'newMessage',
			},
			{
				displayName: 'Platform',
				name: 'platform',
				type: 'options',
				required: true,
				options: [
					{ name: 'Facebook', value: 'facebook' },
					{ name: 'Instagram', value: 'instagram' },
				],
				default: 'instagram',
			},
			{ ...accountField, typeOptions: { loadOptionsDependsOn: ['platform'] } },
			{
				...facebookPageField,
				displayOptions: { show: { event: ['newMessage'], platform: ['facebook'] } },
				typeOptions: { loadOptionsDependsOn: ['accountId.value'] },
			},
			{
				displayName:
					'Publishing starts with new incoming messages. Testing fetches the latest incoming message.',
				name: 'messageNotice',
				displayOptions: { show: { event: ['newMessage'] } },
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Include Replies',
				name: 'includeReplies',
				required: true,
				type: 'boolean',
				default: false,
				description:
					'Whether to include audience replies. Only top-level comments can receive public replies.',
				displayOptions: { show: { event: ['newComment'] } },
			},
			{
				displayName: 'Filters',
				name: 'commentFilters',
				type: 'collection',
				default: {},
				placeholder: 'Add Filter',
				displayOptions: { show: { event: ['newComment'] } },
				options: [
					{
						...publishedPostField,
						name: 'postId',
						description: 'Watch a single post by its published post ID or post submission ID',
						typeOptions: { loadOptionsDependsOn: ['platform', 'accountId.value'] },
					},
				],
			},
		],
	};

	methods = { listSearch: { getAccounts, getSubaccounts, getPublishedPosts } };

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const node = this.getNode();
		const platform = this.getNodeParameter('platform');
		const accountId = locatorId(this.getNodeParameter('accountId'));
		if (platform !== 'instagram' && platform !== 'facebook')
			throw new NodeOperationError(node, 'Choose Instagram or Facebook.');
		if (!/^[1-9]\d*$/.test(accountId))
			throw new NodeOperationError(node, 'Choose a connected account or enter its numeric ID.');
		const comments = this.getNodeParameter('event', 'newMessage') === 'newComment';
		const resource = comments ? 'comment' : 'message';
		const needsPage = !comments && platform === 'facebook';
		const pageId = needsPage ? locatorId(this.getNodeParameter('facebookPageId', '')) : '';
		if (needsPage && !/^\d+$/.test(pageId))
			throw new NodeOperationError(node, 'Choose a Facebook Page or enter its numeric ID.');

		const filters = comments ? (this.getNodeParameter('commentFilters', {}) as IDataObject) : {};
		const postId = locatorId(filters.postId);
		if ('postId' in filters && !postId)
			throw new NodeOperationError(node, 'Choose a published post or remove the post filter.');
		const includeReplies = comments && this.getNodeParameter('includeReplies', false) === true;

		const manual = this.getMode() === 'manual';
		const startedAt = Date.now();
		const scope = JSON.stringify([
			node.credentials?.blotatoApi?.id,
			platform,
			accountId,
			...(comments ? [postId, includeReplies] : [pageId]),
		]);
		const key = comments ? 'comments' : 'messages';
		const state = manual ? undefined : this.getWorkflowStaticData('node');
		// n8n can discard the node cursor during its activation probe. Preserve the
		// starting point separately for the first scheduled poll of this node.
		const baselineKey = comments ? `blotatoComments_${node.id}` : `blotatoMessages_${node.id}`;
		const workflow = manual ? undefined : this.getWorkflowStaticData('global');
		const previous = state?.[key] as Checkpoint | undefined;
		const initial = workflow?.[baselineKey] as Checkpoint | undefined;
		const checkpoint =
			previous?.scope === scope ? previous : initial?.scope === scope ? initial : undefined;
		const since = checkpoint?.since ?? startedAt;
		const nextSince = Math.max(since, startedAt - overlapMs);
		const seen = new Map(checkpoint?.seen);
		const cursors = new Set<string>();
		const output: INodeExecutionData[] = [];
		const query: IDataObject = { platform, accountId, limit: 250 };

		if (comments) {
			if (postId) query.postId = postId;
			if (!manual) {
				query.since = new Date(since).toISOString();
				query.until = new Date(startedAt).toISOString();
			}
		}

		// Each poll starts at the newest page. Equal timestamps can span multiple pages.
		while (true) {
			const { items, cursor } = await inboxPage(this, resource, query);
			let pastWindow = false;
			for (const row of items) {
				const time = Date.parse(row.createdAt);
				if (!Number.isFinite(time))
					throw new NodeOperationError(node, `Blotato returned an invalid ${resource} timestamp.`);
				if (!manual && time < since) {
					pastWindow = true;
					break;
				}
				if (row.platform !== platform) continue;
				if (comments) {
					if (
						row.accountId !== accountId ||
						row.isAuthor !== false ||
						row.status !== 'posted' ||
						(!includeReplies && row.parentCommentId !== null) ||
						(!manual && time > startedAt)
					)
						continue;
				} else if (row.direction !== 'incoming' || (pageId && row.recipientId !== pageId)) {
					continue;
				}
				const item = { json: { ...row, accountId } };
				if (manual) return [[item]];
				if (checkpoint && !seen.has(row.id)) output.push(item);
				seen.set(row.id, time);
			}
			if (pastWindow || !cursor) break;
			if (cursors.has(cursor))
				throw new NodeOperationError(node, `Blotato returned a repeated ${resource} cursor.`);
			cursors.add(cursor);
			query.cursor = cursor;
		}

		// Only commit after the entire window has been read successfully.
		if (state && workflow) {
			const next = {
				scope,
				since: nextSince,
				seen: [...seen].filter(([, time]) => time >= nextSince),
			};
			state[key] = next;
			if (!checkpoint) {
				delete state[comments ? 'messages' : 'comments'];
				delete workflow[comments ? `blotatoMessages_${node.id}` : `blotatoComments_${node.id}`];
				workflow[baselineKey] = next;
			}
		}
		return output.length ? [output.reverse()] : null;
	}
}
