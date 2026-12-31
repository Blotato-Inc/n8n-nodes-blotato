import type { IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

const displayOptions = { show: { '/platform': ['telegram'] } };

export const telegramOptions: INodeProperties[] = [
	{
		displayName: 'Disable Link Preview',
		name: 'telegramDisableLinkPreview',
		type: 'boolean',
		default: false,
		displayOptions,
		description: 'Whether to hide the preview of the first link in text-only messages',
	},
	{
		displayName: 'Protect Content',
		name: 'telegramProtectContent',
		type: 'boolean',
		default: false,
		displayOptions,
		description: 'Whether to prevent members from forwarding or saving the post',
	},
	{
		displayName: 'Send Silently',
		name: 'telegramDisableNotification',
		type: 'boolean',
		default: false,
		displayOptions,
		description: 'Whether to deliver the post without a notification sound',
	},
	{
		displayName: 'Text Format',
		name: 'telegramParseMode',
		type: 'options',
		default: 'HTML',
		displayOptions,
		options: [
			{ name: 'HTML', value: 'HTML' },
			{ name: 'Markdown', value: 'Markdown' },
			{ name: 'MarkdownV2', value: 'MarkdownV2' },
		],
		description:
			'Telegram formatting for text and captions. Escape reserved characters when using MarkdownV2.',
	},
];

export type TelegramOptions = {
	telegramDisableLinkPreview?: boolean;
	telegramProtectContent?: boolean;
	telegramDisableNotification?: boolean;
	telegramParseMode?: string;
};

type Message = { text: string; mediaUrls: string[] };

export function telegramTarget(
	this: IExecuteFunctions,
	itemIndex: number,
	content: Message & { additionalPosts?: Message[] },
	options: TelegramOptions,
) {
	const invalid = (message: string) =>
		new NodeOperationError(this.getNode(), message, { itemIndex });

	for (const [index, message] of [content, ...(content.additionalPosts ?? [])].entries()) {
		const label = index ? `Telegram reply ${index}` : 'Telegram post';
		const { text, mediaUrls } = message;
		if (typeof text !== 'string' || (!text.trim() && !mediaUrls.length)) {
			throw invalid(`${label} needs text or at least one image or video.`);
		}
		if (mediaUrls.length > 20) {
			throw invalid(`${label} can have at most 20 images and videos combined.`);
		}
		if (
			mediaUrls.some(
				(url) => typeof url !== 'string' || !/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url),
			)
		) {
			throw invalid(`${label} needs a public HTTP or HTTPS URL for each attachment.`);
		}
		// Blotato applies the final weighted count, including double-width characters.
		if (mediaUrls.length && text.length > 1024) {
			throw invalid(`${label} exceeds the 1,024-character caption limit.`);
		}
		if (text.length > 4096) {
			throw invalid(`${label} exceeds the 4,096-character text limit.`);
		}
	}

	const {
		telegramParseMode: parseMode,
		telegramDisableNotification: disableNotification,
		telegramProtectContent: protectContent,
		telegramDisableLinkPreview: disableLinkPreview,
	} = options;
	if (parseMode !== undefined && !['HTML', 'Markdown', 'MarkdownV2'].includes(parseMode)) {
		throw invalid('Choose HTML, Markdown or MarkdownV2 for Telegram text formatting.');
	}
	const flags = { disableNotification, protectContent, disableLinkPreview };
	const target: { targetType: string; [key: string]: unknown } = { targetType: 'telegram' };
	if (parseMode !== undefined) target.parseMode = parseMode;
	for (const [name, value] of Object.entries(flags)) {
		if (value === undefined) continue;
		if (typeof value !== 'boolean') throw invalid(`Telegram ${name} must be true or false.`);
		target[name] = value;
	}
	return target;
}
