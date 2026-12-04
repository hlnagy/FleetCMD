import { SetMetadata } from '@nestjs/common';

export const READONLY_AI_ENDPOINT_KEY = 'isReadOnlyAiEndpoint';
export const ReadOnlyAiEndpoint = () => SetMetadata(READONLY_AI_ENDPOINT_KEY, true);
