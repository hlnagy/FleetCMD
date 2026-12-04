import { Module } from '@nestjs/common';
import { AiService } from './ai.service';
import { AiController } from './ai.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AnomaliiModule } from '../anomalii/anomalii.module';
import { StocuriGarantiiModule } from '../stocuri-garantii/stocuri-garantii.module';
import { CombustibilModule } from '../combustibil/combustibil.module';
import { RobiToolsService } from './tools/robi-tools.service';
import { GeminiProviderAdapter } from './providers/gemini-provider.adapter';

@Module({
  imports: [PrismaModule, AnomaliiModule, StocuriGarantiiModule, CombustibilModule],
  controllers: [AiController],
  providers: [GeminiProviderAdapter, RobiToolsService, AiService],
  exports: [AiService],
})
export class AiModule {}
