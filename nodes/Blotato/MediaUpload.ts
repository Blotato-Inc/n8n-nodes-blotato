import type { IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

const contentTypes: Record<string, string> = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	gif: 'image/gif',
	heic: 'image/heic',
	avif: 'image/avif',
	mp4: 'video/mp4',
	mov: 'video/quicktime',
	m4v: 'video/x-m4v',
	webm: 'video/webm',
	avi: 'video/x-msvideo',
};

function httpsUrl(value: unknown): value is string {
	if (typeof value !== 'string' || !URL.canParse(value)) return false;
	const url = new URL(value);
	return url.protocol === 'https:' && !url.username && !url.password;
}

function uploadError(error: unknown, transfer: boolean) {
	const e = error as { response?: { status?: number }; statusCode?: number; httpCode?: number };
	const status = Number(e?.response?.status ?? e?.statusCode ?? e?.httpCode);
	const reason = status ? ` (HTTP ${status})` : '';
	if (status === 413) return 'File too large. Check the upload limit on your Blotato plan.';
	if (status === 429) return 'Upload rate limit reached. Wait before retrying.';
	if (transfer)
		return `File transfer failed${reason}. Check the file size and retry to request a fresh upload link.`;
	if (status === 401) return 'Check the API key in your Blotato credential.';
	if (status === 403) return 'Check the Blotato account and plan permissions for media uploads.';
	return `Could not request an upload link${reason}. Check the file name and extension.`;
}

async function upload(ctx: IExecuteFunctions, index: number) {
	const field = String(ctx.getNodeParameter('binaryPropertyName', index, 'data')).trim();
	if (!field) throw new Error('Enter the Input Binary Field containing the file.');
	// Tool arguments are JSON. Only accept a file from the incoming agent item.
	const agentInput = ctx.getNode().type?.endsWith('Tool')
		? ctx.getWorkflowDataProxy(index).$input
		: undefined;
	if (agentInput && agentInput.all().length > 1)
		throw new Error('Pass one item at a time to the AI Agent so it uploads the correct file.');
	const binary = agentInput
		? agentInput.item?.binary?.[field]
		: ctx.helpers.assertBinaryData(index, field);
	if (!binary) throw new Error('Connect a file to the AI Agent and check the Input Binary Field.');
	const options = ctx.getNodeParameter('uploadOptions', index, {}) as { fileName?: string };
	const metadata = binary.id ? await ctx.helpers.getBinaryMetadata(binary.id) : undefined;
	const filename = (options.fileName?.trim() || binary.fileName || metadata?.fileName || '').trim();
	const extension = /^.+\.([a-z0-9]+)$/i.exec(filename)?.[1].toLowerCase();
	if (!extension || /[/\\\r\n]/.test(filename))
		throw new Error(
			'Set File Name under Options to a file name with an extension, such as video.mp4.',
		);
	const mime = binary.mimeType || metadata?.mimeType;
	const contentType = mime && mime !== 'application/octet-stream' ? mime : contentTypes[extension];
	if (!contentType || !/^(image|video|audio)\/[a-z0-9.+-]+$/i.test(contentType)) {
		throw new Error('Provide a media file with a valid MIME type or a recognized file extension.');
	}

	// Avoid loading storage-backed files into memory or encoding them as base64.
	let buffer: Buffer | undefined;
	if (!binary.id) {
		buffer = agentInput
			? Buffer.from(binary.data, 'base64')
			: await ctx.helpers.getBinaryDataBuffer(index, field);
	}
	const size = metadata?.fileSize ?? buffer?.length;
	if (!size || !Number.isSafeInteger(size) || size < 1)
		throw new Error('Provide a non-empty file with a known size.');

	const { server } = await ctx.getCredentials('blotatoApi');
	let links;
	try {
		links = await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'blotatoApi', {
			method: 'POST',
			url: server + '/v2/media/uploads',
			json: true,
			body: { filename },
			disableFollowRedirect: true,
		});
	} catch (error) {
		throw new NodeOperationError(ctx.getNode(), uploadError(error, false), { itemIndex: index });
	}
	const { presignedUrl, publicUrl } = links ?? {};
	if (
		!httpsUrl(presignedUrl) ||
		!httpsUrl(publicUrl) ||
		publicUrl === presignedUrl ||
		/[?#]/.test(publicUrl)
	) {
		throw new Error('Blotato did not return valid upload and public URLs.');
	}

	// The signed PUT authorizes itself. Never attach Blotato credentials or expose the signed URL.
	const stream = binary.id ? await ctx.helpers.getBinaryStream(binary.id) : undefined;
	try {
		await ctx.helpers.httpRequest({
			method: 'PUT',
			url: presignedUrl,
			disableFollowRedirect: true,
			headers: { 'Content-Type': contentType, 'Content-Length': size },
			// Older n8n workflow types omit the stream supported by the HTTP helper.
			body: buffer ?? (stream as unknown as IHttpRequestOptions['body']),
		});
	} catch (error) {
		throw new NodeOperationError(ctx.getNode(), uploadError(error, true), { itemIndex: index });
	} finally {
		stream?.destroy();
	}
	return { url: publicUrl };
}

export async function uploadFileDirectly(this: IExecuteFunctions, index: number) {
	try {
		return await upload(this, index);
	} catch (error) {
		if (this.continueOnFail()) return { error: error.message };
		throw new NodeOperationError(this.getNode(), error.message, { itemIndex: index });
	}
}
