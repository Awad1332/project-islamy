import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  heatmapQuerySchema, recoveryCartQuerySchema, recoveryContactSchema, recoveryDaysSchema, recoveryMessageSchema,
  recoveryStatusSchema, recoveryVisitorQuerySchema, trackingSettingsSchema,
} from '@abaya/shared';
import { CurrentUser, Public, RequirePermission, type AuthUser } from '../../common/auth';
import { ZBody, ZQuery } from '../../common/zod';
import { env } from '../../config/env';
import { RecoveryService } from './recovery.service';
import { trackerScript } from './tracker';

/** Public storefront endpoints: tracker script, event beacons, Salla webhooks. */
@ApiTags('recovery-public')
@Controller()
export class TrackingController {
  constructor(private readonly svc: RecoveryService) {}

  @Public() @Throttle({ default: { limit: 600, ttl: 60_000 } }) @Get('t/:file')
  async script(@Param('file') file: string, @Res() res: Response) {
    const key = file.replace(/\.js$/, '');
    const site = await this.svc.siteForScript(key);
    const endpoint = `${env().APP_URL.replace(/\/$/, '')}/api/t/${site.publicKey}/collect`;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(trackerScript(site.publicKey, endpoint));
  }

  @Public() @Throttle({ default: { limit: 1200, ttl: 60_000 } }) @HttpCode(204) @Post('t/:key/collect')
  async collect(@Param('key') key: string, @Req() req: Request, @Body() body: unknown) {
    await this.svc.collect(key, body, typeof req.headers.origin === 'string' ? req.headers.origin : undefined);
  }

  /** Salla webhooks, signed with the "Signature" strategy (x-salla-signature = HMAC-SHA256 of the raw body). */
  @Public() @Throttle({ default: { limit: 600, ttl: 60_000 } }) @HttpCode(200) @Post('webhooks/salla/:tenantId')
  salla(@Param('tenantId') t: string, @Req() req: RawBodyRequest<Request>, @Headers('x-salla-signature') sig: string | undefined, @Body() body: unknown) {
    return this.svc.sallaWebhook(t, req.rawBody, sig, body);
  }
}

@ApiTags('recovery')
@Controller('recovery')
export class RecoveryController {
  constructor(private readonly svc: RecoveryService) {}

  @RequirePermission('customers:read') @Get('setup')
  setup(@CurrentUser() u: AuthUser) { return this.svc.setup(u); }
  @RequirePermission('integrations:manage') @Put('setup')
  updateSetup(@CurrentUser() u: AuthUser, @ZBody(trackingSettingsSchema) b: z.infer<typeof trackingSettingsSchema>) { return this.svc.updateSettings(u, b); }
  @RequirePermission('integrations:manage') @Post('setup/rotate-key')
  rotate(@CurrentUser() u: AuthUser) { return this.svc.rotateKey(u); }
  @RequirePermission('customers:write') @Post('sync')
  sync(@CurrentUser() u: AuthUser) { return this.svc.sync(u); }

  @RequirePermission('customers:read') @Get('overview')
  overview(@CurrentUser() u: AuthUser, @ZQuery(recoveryDaysSchema) q: z.infer<typeof recoveryDaysSchema>) { return this.svc.overview(u, q.days); }

  @RequirePermission('customers:read') @Get('visitors')
  visitors(@CurrentUser() u: AuthUser, @ZQuery(recoveryVisitorQuerySchema) q: z.infer<typeof recoveryVisitorQuerySchema>) { return this.svc.visitors(u, q); }
  @RequirePermission('customers:read') @Get('visitors/:id')
  visitor(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.visitor(u, id); }
  @RequirePermission('customers:write') @Patch('visitors/:id')
  visitorStatus(@CurrentUser() u: AuthUser, @Param('id') id: string, @ZBody(recoveryStatusSchema) b: z.infer<typeof recoveryStatusSchema>) { return this.svc.setVisitorStatus(u, id, b.status); }

  @RequirePermission('customers:read') @Get('carts')
  carts(@CurrentUser() u: AuthUser, @ZQuery(recoveryCartQuerySchema) q: z.infer<typeof recoveryCartQuerySchema>) { return this.svc.carts(u, q); }
  @RequirePermission('customers:read') @Get('carts/:id')
  cart(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.cart(u, id); }
  @RequirePermission('customers:write') @Patch('carts/:id')
  cartStatus(@CurrentUser() u: AuthUser, @Param('id') id: string, @ZBody(recoveryStatusSchema) b: z.infer<typeof recoveryStatusSchema>) { return this.svc.setCartStatus(u, id, b.status); }

  @RequirePermission('customers:read') @Get('pages')
  pages(@CurrentUser() u: AuthUser, @ZQuery(recoveryDaysSchema) q: z.infer<typeof recoveryDaysSchema>) { return this.svc.pages(u, q.days); }
  @RequirePermission('customers:read') @Get('heatmap')
  heatmap(@CurrentUser() u: AuthUser, @ZQuery(heatmapQuerySchema) q: z.infer<typeof heatmapQuerySchema>) { return this.svc.heatmap(u, q); }

  @RequirePermission('customers:read') @Post('messages')
  messages(@CurrentUser() u: AuthUser, @ZBody(recoveryMessageSchema) b: z.infer<typeof recoveryMessageSchema>) { return this.svc.messages(u, b); }
  @RequirePermission('customers:write') @Post('contact')
  contact(@CurrentUser() u: AuthUser, @ZBody(recoveryContactSchema) b: z.infer<typeof recoveryContactSchema>) { return this.svc.contact(u, b); }
}
