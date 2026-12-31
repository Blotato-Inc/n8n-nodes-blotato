import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

const displayOptions = { show: { resource: ['dmAutomation'], operation: ['setTriggerStatus'] } };
export const triggerStatusFields: INodeProperties[] = [
	{
		displayName: 'Trigger',
		name: 'dmTriggerType',
		type: 'options',
		required: true,
		default: '',
		displayOptions,
		options: [
			{ name: 'Select a Trigger', value: '' },
			{ name: 'Comments', value: 'comment-received' },
			{ name: 'Sends a DM', value: 'message-received' },
		],
		description: 'Choose an existing trigger. Its current ID is looked up on each run.',
	},
	{
		displayName: 'Trigger Status',
		name: 'dmTriggerStatus',
		type: 'options',
		required: true,
		default: '',
		displayOptions,
		options: [
			{ name: 'Select a Status', value: '' },
			{ name: 'Disable', value: 'disable' },
			{ name: 'Enable', value: 'enable' },
		],
		description: 'Enabling a trigger on a draft leaves the automation unpublished',
	},
	{
		displayName:
			'Changes take effect immediately when live. Keep one trigger enabled or use Update to move the automation to draft.',
		name: 'dmTriggerNotice',
		type: 'notice',
		default: '',
		displayOptions,
	},
];

const lastTrigger =
	'A live automation needs one enabled trigger. Enable another trigger first or use Update → Move to Draft.';
const unconfirmed = 'Trigger change is unconfirmed. Check DM Automation → Get before retrying.';

export async function setTriggerStatus(
	ctx: IExecuteFunctions,
	index: number,
	load: () => Promise<IDataObject>,
): Promise<IDataObject> {
	const type = ctx.getNodeParameter('dmTriggerType', index, '');
	const status = ctx.getNodeParameter('dmTriggerStatus', index, '');
	if (type !== 'comment-received' && type !== 'message-received')
		throw new Error('Choose Comments or Sends a DM.');
	if (status !== 'enable' && status !== 'disable') throw new Error('Choose Enable or Disable.');
	const isActive = status === 'enable';

	// Even a message edit can reissue IDs. Resolve by type immediately before writing.
	const flow = await load();
	const triggers = flow.triggers as IDataObject[];
	const matches = triggers.filter((rule) => rule?.type === type);
	const id = matches[0]?.id;
	if (
		matches.length !== 1 ||
		typeof id !== 'string' ||
		!id.trim() ||
		id === '.' ||
		id === '..' ||
		triggers.some((rule) => rule !== matches[0] && rule?.id === id)
	)
		throw new Error('Could not identify a unique trigger. Check DM Automation → Get.');
	if (
		!isActive &&
		flow.isActive &&
		!triggers.some((rule) => rule?.id && rule.id !== id && rule.isActive !== false)
	)
		throw new Error(lastTrigger);

	const { server } = await ctx.getCredentials('blotatoApi');
	let result;
	try {
		result = await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			method: 'PATCH',
			url:
				server +
				'/v2/dm-automations/' +
				encodeURIComponent(String(flow.id)) +
				'/triggers/' +
				encodeURIComponent(id),
			body: { patch: { isActive } },
			json: true,
		});
	} catch (error) {
		const code = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const errorCode = Number(
			error.response?.data?.code ?? error.response?.body?.code ?? error.error?.code,
		);
		if (code === 422 && errorCode === 20303)
			throw new NodeOperationError(ctx.getNode(), lastTrigger);
		const hints: Record<number, string> = {
			401: 'Check your Blotato API key.',
			403: 'Check your permission to update DM automation triggers.',
			404: 'The automation or trigger may have changed. Check DM Automation → Get before retrying.',
			422: isActive
				? 'Check the selected trigger in Blotato.'
				: 'Check the selected trigger in Blotato. ' + lastTrigger,
			429: 'Blotato rate limit reached. Wait before retrying.',
		};
		throw new NodeOperationError(ctx.getNode(), hints[code] ?? unconfirmed);
	}

	let trigger = result?.trigger;
	if (trigger?.id !== id || trigger.type !== type)
		throw new NodeOperationError(ctx.getNode(), unconfirmed);
	if (trigger.isActive === undefined) {
		// Some responses omit isActive. Confirm the same ID without repeating the write.
		try {
			const current = (await load()).triggers as IDataObject[];
			trigger = current.find((rule) => rule.id === id && rule.type === type);
		} catch {
			throw new NodeOperationError(ctx.getNode(), unconfirmed);
		}
	}
	if (trigger?.isActive !== isActive) throw new NodeOperationError(ctx.getNode(), unconfirmed);
	const { keywords, matchMode, postId } = trigger;
	return {
		id,
		type,
		isActive,
		keywords,
		matchMode,
		...(type === 'comment-received' && postId !== undefined && { postId }),
	};
}
