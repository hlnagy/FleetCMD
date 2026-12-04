import { Controller, Post, Get, Body, Req, Res, ForbiddenException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AiService } from './ai.service';
import { ReadOnlyAiEndpoint } from '../auth/readonly-ai-endpoint.decorator';
import { SkipAudit } from '../audit/skip-audit.decorator';
import { AiChatRequest, AiUserContext } from './ai.types';

function extractAuthenticatedUser(req: Request): AiUserContext {
  const user = (req as any).user;
  if (!user || !user.rol) {
    throw new ForbiddenException('Identitate autentificată lipsă.');
  }
  if (String(user.rol).toUpperCase() === 'COMBUSTIBIL') {
    throw new ForbiddenException('Acces interzis. Contul Combustibil nu are acces la Robi AI.');
  }
  return {
    sub: String(user.sub || ''),
    username: user.username,
    rol: String(user.rol).toUpperCase(),
    nume: String(user.nume || 'Utilizator'),
  };
}

@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('chat')
  @ReadOnlyAiEndpoint()
  @SkipAudit()
  async chat(@Req() req: Request, @Body() body: AiChatRequest) {
    const user = extractAuthenticatedUser(req);
    return this.aiService.chat(
      {
        message: body?.message || '',
        history: Array.isArray(body?.history) ? body.history : [],
        currentRoute: typeof body?.currentRoute === 'string' ? body.currentRoute : undefined,
      },
      user,
    );
  }

  @Post('chat/stream')
  @ReadOnlyAiEndpoint()
  @SkipAudit()
  async chatStream(@Req() req: Request, @Res() res: Response, @Body() body: AiChatRequest) {
    const user = extractAuthenticatedUser(req);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    let clientDisconnected = false;
    req.on('close', () => {
      clientDisconnected = true;
    });

    const writeEvent = (event: any) => {
      if (clientDisconnected || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
      if (typeof (res as any).flush === 'function') {
        (res as any).flush();
      }
    };

    try {
      await this.aiService.chatStream(
        {
          message: body?.message || '',
          history: Array.isArray(body?.history) ? body.history : [],
          currentRoute: typeof body?.currentRoute === 'string' ? body.currentRoute : undefined,
        },
        user,
        writeEvent,
      );
    } catch (err: any) {
      writeEvent({
        type: 'error',
        message: err?.message || 'Eroare internă în fluxul Robi AI.',
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  }

  @Get('fleet-kpi')
  async getQuickKpi(@Req() req: Request) {
    const user = extractAuthenticatedUser(req);
    return this.aiService.getQuickKpi(user);
  }

  @Get('status')
  async getStatus(@Req() req: Request) {
    extractAuthenticatedUser(req);
    return this.aiService.getStatus();
  }
}
