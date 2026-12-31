import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	automationOptions,
	keywordList,
	publicReplies,
	text,
	type Options,
} from './DmAutomationCreate';

const triggerFields = ['commentTrigger', 'messageTrigger'];
const removable = [
	...triggerFields,
	'buttons',
	'commentReply',
	'emailGate',
	'followGate',
	'followUp',
	'openingDm',
	'webhook',
];

// PATCH replaces the full array. Keep every untouched rule, including its enabled state,
// and send only writable fields. Blotato assigns new trigger IDs after an edit.
function mergeTriggers(
	current: IDataObject[],
	fields: IDataObject,
	remove: string[],
): IDataObject[] {
	const rules = new Map<string, IDataObject>();
	for (const row of current) {
		const { type, keywords, matchMode, isActive, postId } = row;
		if (
			(type !== 'comment-received' && type !== 'message-received') ||
			rules.has(type) ||
			!Array.isArray(keywords) ||
			keywords.some((k) => typeof k !== 'string') ||
			(isActive !== undefined && typeof isActive !== 'boolean') ||
			(matchMode !== undefined &&
				!['exact', 'contains', 'starts_or_ends_with'].includes(String(matchMode))) ||
			(type === 'comment-received' &&
				postId != null &&
				(typeof postId !== 'string' || !postId.trim()))
		)
			throw new Error('Cannot safely replace these triggers. Review the automation in Blotato.');
		rules.set(type, {
			type,
			keywords,
			...(matchMode !== undefined && { matchMode }),
			...(isActive !== undefined && { isActive }),
			...(type === 'comment-received' && { postId: postId ?? null }),
		});
	}
	for (const field of triggerFields) {
		const comment = field === 'commentTrigger';
		const type = comment ? 'comment-received' : 'message-received';
		if (remove.includes(field)) {
			if (!rules.delete(type))
				throw new Error('The selected trigger does not exist. Refresh the automation.');
			continue;
		}
		if (!(field in fields)) continue;
		const settings = (fields[field] as { settings?: IDataObject })?.settings;
		if (!settings)
			throw new Error('Configure the selected trigger or remove it from Update Fields.');
		const { keywordMode = 'keep', matchMode = 'keep', watch = 'keep' } = settings;
		const previous = rules.get(type);
		const rule: IDataObject = { ...previous, type };
		if (keywordMode === 'all') rule.keywords = [];
		else if (keywordMode === 'replace')
			rule.keywords = keywordList(settings.keywords, 'replace', comment ? 'comment' : 'message');
		else if (keywordMode !== 'keep' || !previous)
			throw new Error('Choose Replace or Match All for a new trigger.');
		if (keywordMode !== 'all' && matchMode !== 'keep') {
			if (!['exact', 'contains', 'starts_or_ends_with'].includes(String(matchMode)))
				throw new Error('Choose a valid match mode.');
			rule.matchMode = matchMode;
		}
		if (comment) {
			if (watch === 'all') rule.postId = null;
			else if (watch === 'one') {
				if (typeof settings.postId !== 'string' || !settings.postId.trim())
					throw new Error('Enter a tracked Blotato post ID or choose On Any Post or Reel.');
				rule.postId = settings.postId.trim();
			} else if (watch !== 'keep' || !previous)
				throw new Error(
					'Choose On a Specific Post or Reel or On Any Post or Reel for the new comment trigger.',
				);
		}
		if (keywordMode === 'keep' && matchMode === 'keep' && (!comment || watch === 'keep'))
			throw new Error('Choose at least one change for the selected trigger.');
		rules.set(type, rule);
	}
	return [...rules.values()];
}

async function buildPatch(
	ctx: IExecuteFunctions,
	index: number,
	load: () => Promise<IDataObject>,
): Promise<IDataObject> {
	const status = ctx.getNodeParameter('dmStatus', index, 'keep');
	const fields = ctx.getNodeParameter('dmUpdates', index, {}) as IDataObject;
	const patch: IDataObject = {};
	if (status === 'activate') patch.isActive = true;
	else if (status === 'draft') patch.isActive = false;
	else if (status !== 'keep') throw new Error('Choose a valid automation status.');
	const remove = fields.remove ?? [];
	if (!Array.isArray(remove) || remove.some((k) => typeof k !== 'string' || !removable.includes(k)))
		throw new Error('Choose valid fields to remove.');
	for (const key of remove as string[]) {
		if (key in fields)
			throw new Error('A field cannot be replaced and removed in the same update.');
		if (!triggerFields.includes(key)) patch[key] = key === 'buttons' ? [] : null;
	}
	if ('name' in fields) patch.name = text(fields.name, 'Name', 60);
	if ('dmMessage' in fields) patch.dmMessage = text(fields.dmMessage, 'Message', 640);
	const changesRules = triggerFields.some((k) => k in fields || remove.includes(k));
	const needsFlow =
		changesRules ||
		status === 'activate' ||
		'commentReply' in fields ||
		'followGate' in fields ||
		'followUp' in fields ||
		'openingDm' in fields ||
		remove.includes('openingDm');
	const current = needsFlow ? await load() : undefined;
	const rules = (current?.triggers ?? []) as IDataObject[];
	const next = changesRules ? mergeTriggers(rules, fields, remove as string[]) : rules;
	if (changesRules) {
		if (!next.length && status !== 'draft')
			throw new Error('Select Move to Draft to remove every trigger.');
		patch.triggers = next;
	}
	const live = patch.isActive ?? current?.isActive;
	if (
		(changesRules || status === 'activate') &&
		live &&
		!next.some((rule) => rule.isActive !== false)
	)
		throw new Error(
			'A live automation needs an active trigger. Keep one enabled or select Move to Draft.',
		);
	const comments = next.some((rule) => rule.type === 'comment-received');
	const instagram = current?.platform === 'instagram';
	if ('followGate' in fields && !instagram) throw new Error('Ask for a Follow requires Instagram.');
	if (('commentReply' in fields || 'openingDm' in fields) && !comments)
		throw new Error('Reply to the Comment and Send an Opening DM require a comment trigger.');
	if ('commentReply' in fields) patch.commentReply = publicReplies(fields.commentReply, instagram);
	const opening = Boolean(current?.openingDm) && !remove.includes('openingDm');
	const options = fields as Options;
	if ('buttons' in fields && !options.buttons?.button?.length)
		throw new Error('Add 1 to 3 link buttons or use Remove Fields to clear them.');
	Object.assign(patch, automationOptions(options, instagram, comments, opening));
	if (
		comments &&
		!opening &&
		!patch.openingDm &&
		(patch.followUp || (live && current?.followUp && !remove.includes('followUp')))
	)
		throw new Error(
			'Keep Send an Opening DM or remove Send a Follow-Up for a live comment trigger.',
		);
	if (!Object.keys(patch).length)
		throw new Error('Add a field to update or choose a status change.');
	return patch;
}

export async function updateAutomation(
	ctx: IExecuteFunctions,
	index: number,
	id: string,
	load: () => Promise<IDataObject>,
): Promise<IDataObject> {
	const patch = await buildPatch(ctx, index, load);
	const { server } = await ctx.getCredentials('blotatoApi');
	const uncertain = 'Update is unconfirmed. Check DM Automation → Get before retrying.';
	let result;
	try {
		result = await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			method: 'PATCH',
			url: server + '/v2/dm-automations/' + encodeURIComponent(id),
			body: { patch },
			json: true,
		});
	} catch (error) {
		const status = Number(error.statusCode ?? error.response?.status ?? error.httpCode);
		const hints: Record<number, string> = {
			400: 'Check the selected settings, trigger keywords and public replies.',
			401: 'Check your Blotato API key.',
			402: 'Check DM slot availability and billing in Blotato before publishing.',
			403: 'Check DM automation access and messaging permissions in Blotato.',
			404: 'Check the automation ID, connected account and tracked post ID.',
			422:
				patch.isActive === true
					? 'Check the active triggers, required steps, DM slots and billing before publishing.'
					: 'Check the trigger settings, tracked post ID and required message steps.',
			429: 'Blotato rate limit reached. Wait before updating again.',
		};
		throw new NodeOperationError(ctx.getNode(), hints[status] ?? uncertain);
	}
	const flow = result?.flow;
	if (
		flow?.id !== id ||
		typeof flow.isActive !== 'boolean' ||
		!Array.isArray(flow.triggers) ||
		(patch.isActive !== undefined && flow.isActive !== patch.isActive)
	)
		throw new Error(uncertain);
	return flow;
}
