import { Controller, Get, Post, Body, Param, Patch, Delete, Query } from '@nestjs/common';
import { MentenantaService } from './mentenanta.service';

@Controller('mentenanta')
export class MentenantaController {
  constructor(private readonly mentenantaService: MentenantaService) {}

  // Mecanici & Echipă Atelier
  @Get('mecanici')
  getMecanici() {
    return this.mentenantaService.getMecanici();
  }

  @Post('mecanici')
  createMecanic(@Body() body: { nume: string; functie?: string; telefon?: string }) {
    return this.mentenantaService.createMecanic(body);
  }

  @Patch('mecanici/:id')
  updateMecanic(
    @Param('id') id: string,
    @Body() body: { nume?: string; functie?: string; telefon?: string },
  ) {
    return this.mentenantaService.updateMecanic(id, body);
  }

  @Delete('mecanici/:id')
  deleteMecanic(@Param('id') id: string) {
    return this.mentenantaService.deleteMecanic(id);
  }

  @Get('istoric-servicii-mecanic')
  getIstoricServiciiMecanic(@Query('mecanic') mecanic?: string) {
    return this.mentenantaService.getIstoricServiciiMecanic(mecanic);
  }

  // Centralizator Complet Sarcini Mentenanță Flotă
  @Get('flota-sarcini')
  getToateSarcinileFlota() {
    return this.mentenantaService.getToateSarcinileFlota();
  }

  @Patch('sarcina/:id/finalizeaza-direct')
  finalizeazaSarcinaDirect(@Param('id') id: string) {
    return this.mentenantaService.finalizeazaSarcinaDirect(id);
  }

  @Get('profile')
  getProfile() {
    return this.mentenantaService.getProfileMentenanta();
  }

  @Post('profile')
  createProfil(@Body() body: any) {
    return this.mentenantaService.createProfilMentenanta(body);
  }

  @Post('sarcina')
  createSarcina(@Body() body: any) {
    return this.mentenantaService.createSarcinaMentenanta(body);
  }

  @Get('vehicul/:vehiculId')
  getSarciniPerVehicul(@Param('vehiculId') vehiculId: string) {
    return this.mentenantaService.getSarciniPerVehicul(vehiculId);
  }

  @Post('comanda-lucru')
  createComandaLucru(@Body() body: any) {
    return this.mentenantaService.createComandaLucru(body);
  }

  @Post('comanda-lucru/:id/adauga-element')
  adaugaElementComanda(@Param('id') id: string, @Body() body: any) {
    return this.mentenantaService.adaugaElementComanda(id, body);
  }

  @Patch('comanda-lucru/:id/finalizeaza')
  finalizeazaComandaLucru(
    @Param('id') id: string,
    @Body() body?: { dataFinalizare?: string | Date },
  ) {
    return this.mentenantaService.finalizeazaComandaLucru(id, body);
  }

  @Patch('comanda-lucru/:id/anuleaza')
  anuleazaComandaLucru(@Param('id') id: string) {
    return this.mentenantaService.anuleazaSauStergeComanda(id);
  }

  @Patch('comanda-lucru/:id/redeschide')
  redeschideComandaLucru(@Param('id') id: string) {
    return this.mentenantaService.redeschideComandaLucru(id);
  }

  @Delete('comanda-lucru/:id')
  deleteComandaLucru(@Param('id') id: string) {
    return this.mentenantaService.deleteComandaLucru(id);
  }

  @Patch('comanda-lucru/:id/devalideaza')
  devalideazaComandaLucru(@Param('id') id: string) {
    return this.mentenantaService.devalideazaComandaLucru(id);
  }

  @Post('comanda-lucru/merge')
  mergeComenziLucru(@Body() body: { targetId: string; sourceIds: string[]; observatii?: string }) {
    return this.mentenantaService.mergeComenziLucru(body);
  }

  @Patch('comanda-lucru/:id/update')
  updateComandaLucru(@Param('id') id: string, @Body() body: any) {
    return this.mentenantaService.updateComandaLucru(id, body);
  }

  @Post('sarcina/:sarcinaId/escaladeaza')
  escaladeazaSarcina(@Param('sarcinaId') sarcinaId: string, @Body() body: any) {
    return this.mentenantaService.escaladeazaSarcinaInAtelier(sarcinaId, body);
  }

  @Get('raport-activitate-costuri')
  getRaportCosturiSiActivitate(
    @Query('vehiculId') vehiculId?: string,
    @Query('categorie') categorie?: string,
    @Query('dataStart') dataStart?: string,
    @Query('dataEnd') dataEnd?: string,
  ) {
    return this.mentenantaService.getRaportCosturiSiActivitate({
      vehiculId,
      categorie,
      dataStart,
      dataEnd,
    });
  }

  // =========================================================================
  // JURNAL COMENZI & NOTE ATELIER (ȘEF ATELIER)
  // =========================================================================

  @Get('note-atelier')
  getNoteAtelier(
    @Query('status') status?: string,
    @Query('categorie') categorie?: string,
    @Query('vehiculId') vehiculId?: string,
    @Query('search') search?: string,
  ) {
    return this.mentenantaService.getNoteAtelier({ status, categorie, vehiculId, search });
  }

  @Post('note-atelier')
  createNotaAtelier(@Body() body: any) {
    return this.mentenantaService.createNotaAtelier(body);
  }

  @Patch('note-atelier/:id')
  updateNotaAtelier(@Param('id') id: string, @Body() body: any) {
    return this.mentenantaService.updateNotaAtelier(id, body);
  }

  @Post('note-atelier/:id/creeaza-deviz')
  creeazaDevizDinNota(@Param('id') id: string, @Body() body: { mecanicResponsabil?: string }) {
    return this.mentenantaService.creeazaDevizDinNota(id, body);
  }

  @Delete('note-atelier/:id')
  deleteNotaAtelier(@Param('id') id: string) {
    return this.mentenantaService.deleteNotaAtelier(id);
  }
}
