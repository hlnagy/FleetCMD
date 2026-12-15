import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  isTireItem,
  parseTireDimensiune,
  parseTireMarca,
  parseTireModel,
} from '../common/tire.utils';
import {
  recalculateInterpolatedCountersForVehicle,
  recalculateTireMileageFromHistory,
  resolveCounterForVehicleAtDate,
  SursaContor,
} from '../common/contor-interpolation.utils';

function isVehicleMth(tipMasurare?: string | null): boolean {
  const tm = String(tipMasurare || '').trim().toUpperCase();
  return tm === 'MTH' || tm === 'ORE' || tm === 'ORE_MTH' || tm === 'M_TH' || tm === 'HOUR' || tm === 'HOURS';
}

@Injectable()
export class AnvelopeService {
  constructor(private prisma: PrismaService) {}

  async getAnvelopeStoc() {
    // 1. Anvelope individuale în stoc (din tabela Anvelopa cu stare 'IN_STOC')
    const anvelopeStoc = await this.prisma.anvelopa.findMany({
      where: { stare: 'IN_STOC' },
      include: { depozit: true, _count: { select: { istoricPermutari: true } } },
      orderBy: { updatedAt: 'desc' },
    });

    const listaIndividuale = anvelopeStoc.map((a) => {
      const hasRulaj = Number(a.rulajTotalKm || 0) > 0;
      const wasMountedBefore = Number(a._count?.istoricPermutari || 0) > 0;
      const wornDepth = Number(a.adancimeCurentaMm || 0) > 0 && Number(a.adancimeCurentaMm) < 15;
      const isNoua = !hasRulaj && !wasMountedBefore && !wornDepth;
      const tag = isNoua ? 'NOUĂ' : 'RULATĂ / REZERVĂ';
      return {
        id: a.id,
        tipSursa: isNoua ? 'ANVELOPA_NOUA_INDIVIDUALA' : 'ANVELOPA_RULATA',
        anvelopaId: a.id,
        articolStocId: null,
        codArticol: a.serieAnvelopa,
        serieAnvelopa: a.serieAnvelopa,
        codDot: a.codDot || '2625',
        marca: a.marca,
        model: a.model,
        dimensiune: a.dimensiune,
        adancimeInitialaMm: 0,
        adancimeCurentaMm: 0,
        pretAchizitie: Number(Number(a.pretAchizitie || 0).toFixed(2)),
        furnizor: a.furnizor || null,
        numarFactura: a.numarFactura || null,
        dataFactura: a.dataFactura || null,
        stocDisponibil: 1,
        depozitId: a.depozitId,
        depozit: a.depozit,
        depozitNume: a.depozit?.nume || 'Depozit Central',
        eticheta: `${tag} [SN: ${a.serieAnvelopa}] ${a.marca} ${a.model} (${a.dimensiune}) • DOT ${a.codDot || '-'} • ${Number(a.pretAchizitie || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2 })} RON • ${a.depozit?.nume || 'Depozit'}`,
      };
    });

    return listaIndividuale;
  }

  // Înregistrare Anvelopă Nouă sau Folosită (cu gestionare înlocuire anvelopă veche)
  async inregistreazaAnvelopaNoua(data: {
    codDot: string;
    serieAnvelopa?: string;
    marca: string;
    model: string;
    dimensiune: string;
    adancimeInitialaMm?: number;
    adancimeCurentaMm?: number;
    pretAchizitie: number;
    furnizor?: string;
    numarFactura?: string;
    dataFactura?: string;
    stare?: string; // "IN_STOC" | "MONTATA"
    depozitId?: string;
    vehiculId?: string;
    pozitieAxId?: string;
    valoareContor?: number;
    dataMontare?: string;
    actiuneAnvelopaVeche?: 'DEMONTARE_IN_STOC' | 'CASARE_STOC';
    operator?: string;
    observatii?: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      let stare = data.stare || 'IN_STOC';
      let kilometrajMontare = 0;
      let oreMontare = 0;
      let sursaContorMontare: SursaContor = 'NESPECIFICAT';
      let sursaContorMontareDetalii: string | null = null;
      let pozitieTarget: any = null;
      let insertedAuthenticAnchor = false;
      let anchorTip: 'KM' | 'MTH' = 'KM';

      const dataMontareFinal = data.dataMontare ? new Date(data.dataMontare) : new Date();
      const mecanic = data.operator || 'Mecanic Atelier';

      if (data.pozitieAxId) {
        pozitieTarget = await tx.pozitieAx.findUnique({
          where: { id: data.pozitieAxId },
          include: { vehicul: true, anvelopa: true },
        });

        if (pozitieTarget && pozitieTarget.vehicul) {
          stare = 'MONTATA';
          const vehIsMth = isVehicleMth(pozitieTarget.vehicul.tipMasurare);
          anchorTip = vehIsMth ? 'MTH' : 'KM';
          const hasManualContor =
            data.valoareContor !== undefined &&
            data.valoareContor !== null &&
            String(data.valoareContor).trim() !== '' &&
            Number(data.valoareContor) > 0;

          let contorFinal = 0;
          if (hasManualContor) {
            contorFinal = Number(data.valoareContor);
            sursaContorMontare = 'MANUAL';
            sursaContorMontareDetalii = null;

            if (contorFinal >= Number(pozitieTarget.vehicul.valoareContorCurent || 0)) {
              await tx.vehicul.update({
                where: { id: pozitieTarget.vehicul.id },
                data: {
                  valoareContorCurent: contorFinal,
                  dataInregistrareContor: dataMontareFinal,
                },
              });
            }
            await tx.istoricContorVehicul.create({
              data: {
                vehiculId: pozitieTarget.vehicul.id,
                tipContor: anchorTip,
                valoareContor: contorFinal,
                dataInregistrare: dataMontareFinal,
                sursa: 'MONTARE_ANVELOPA',
                operator: mecanic,
                observatii: `Montare anvelopă pe axa ${pozitieTarget.numarAx} poz. ${pozitieTarget.codPozitie}`,
              },
            });
            insertedAuthenticAnchor = true;
          } else {
            const est = await resolveCounterForVehicleAtDate(
              tx,
              pozitieTarget.vehicul.id,
              dataMontareFinal,
              anchorTip,
            );
            contorFinal = est.valoare;
            sursaContorMontare = est.sursaContor;
            sursaContorMontareDetalii = est.detalii;
          }

          if (vehIsMth) {
            oreMontare = contorFinal;
          } else {
            kilometrajMontare = contorFinal;
          }
        }
      }

      const serieUnica = data.serieAnvelopa || `SN-${Date.now().toString().slice(-6)}`;
      const valoareContorFinal = kilometrajMontare || oreMontare || 0;

      // Dacă poziția pe axă este deja ocupată de altă anvelopă, executăm acțiunea de înlocuire atomic
      if (pozitieTarget && pozitieTarget.anvelopa) {
        const vechea = pozitieTarget.anvelopa;
        const actiune = data.actiuneAnvelopaVeche || 'DEMONTARE_IN_STOC';
        const vehIsMth = isVehicleMth(pozitieTarget.vehicul?.tipMasurare);
        const prevMountVeche = vehIsMth
          ? Number(vechea.oreMontare || 0)
          : Number(vechea.kilometrajMontare || 0);
        const deltaVeche =
          prevMountVeche > 0 && valoareContorFinal > prevMountVeche
            ? Math.round(valoareContorFinal - prevMountVeche)
            : 0;
        const rulajVecheNou = (vechea.rulajTotalKm || 0) + deltaVeche;

        if (actiune === 'CASARE_STOC') {
          await tx.anvelopa.update({
            where: { id: vechea.id },
            data: {
              stare: 'CASATA',
              vehiculId: null,
              pozitieAxId: null,
              depozitId: null,
              kilometrajMontare: null,
              oreMontare: null,
              sursaContorMontare: 'NESPECIFICAT',
              sursaContorMontareDetalii: null,
              rulajTotalKm: rulajVecheNou,
            },
          });

          await tx.istoricPermutareAnvelopa.create({
            data: {
              anvelopaId: vechea.id,
              vehiculId: pozitieTarget.vehiculId,
              pozitieSursaCod: pozitieTarget.codPozitie,
              pozitieDestCod: 'CASATĂ / DEȘEU',
              valoareContor: valoareContorFinal,
              sursaContor: sursaContorMontare,
              sursaContorDetalii: sursaContorMontareDetalii,
              dataPermutare: dataMontareFinal,
              operator: mecanic,
              observatii: `Demontată & casată definitiv din stoc la montarea anvelopei noi ${serieUnica}`,
            },
          });
        } else {
          await tx.anvelopa.update({
            where: { id: vechea.id },
            data: {
              stare: 'IN_STOC',
              vehiculId: null,
              pozitieAxId: null,
              depozitId: data.depozitId || null,
              kilometrajMontare: null,
              oreMontare: null,
              sursaContorMontare: 'NESPECIFICAT',
              sursaContorMontareDetalii: null,
              rulajTotalKm: rulajVecheNou,
            },
          });

          await tx.istoricPermutareAnvelopa.create({
            data: {
              anvelopaId: vechea.id,
              vehiculId: pozitieTarget.vehiculId,
              pozitieSursaCod: pozitieTarget.codPozitie,
              pozitieDestCod: 'STOC_REZERVĂ',
              valoareContor: valoareContorFinal,
              sursaContor: sursaContorMontare,
              sursaContorDetalii: sursaContorMontareDetalii,
              dataPermutare: dataMontareFinal,
              operator: mecanic,
              observatii: `Demontată în stoc ca anvelopă de rezervă la montarea anvelopei noi ${serieUnica}`,
            },
          });
        }
      }

      const finalDepozitId =
        stare === 'MONTATA' || stare === 'CASATA' || stare === 'RESAPATA'
          ? null
          : data.depozitId || null;

      const anvelopa = await tx.anvelopa.create({
        data: {
          codDot: data.codDot,
          serieAnvelopa: serieUnica,
          marca: data.marca,
          model: data.model,
          dimensiune: data.dimensiune,
          adancimeInitialaMm: 0,
          adancimeCurentaMm: 0,
          pretAchizitie: Number(data.pretAchizitie || 0),
          furnizor: data.furnizor?.trim() || null,
          numarFactura: data.numarFactura?.trim() || null,
          dataFactura: data.dataFactura ? new Date(data.dataFactura) : null,
          stare,
          depozitId: finalDepozitId,
          vehiculId:
            stare === 'MONTATA'
              ? data.vehiculId || (pozitieTarget ? pozitieTarget.vehiculId : null)
              : null,
          pozitieAxId: stare === 'MONTATA' ? data.pozitieAxId || null : null,
          kilometrajMontare,
          oreMontare,
          sursaContorMontare,
          sursaContorMontareDetalii,
        },
      });

      if (data.pozitieAxId && pozitieTarget) {
        await tx.istoricPermutareAnvelopa.create({
          data: {
            anvelopaId: anvelopa.id,
            vehiculId: pozitieTarget.vehiculId,
            pozitieSursaCod: 'ACHIZIȚIE / DEPOZIT',
            pozitieDestCod: pozitieTarget.codPozitie,
            valoareContor: valoareContorFinal,
            sursaContor: sursaContorMontare,
            sursaContorDetalii: sursaContorMontareDetalii,
            dataPermutare: dataMontareFinal,
            operator: mecanic,
            observatii:
              data.observatii || `Montată pe axa ${pozitieTarget.numarAx} poz. ${pozitieTarget.codPozitie}`,
          },
        });
      }

      if (insertedAuthenticAnchor && pozitieTarget?.vehicul?.id) {
        await recalculateInterpolatedCountersForVehicle(tx, pozitieTarget.vehicul.id, anchorTip);
      }

      return anvelopa;
    });
  }

  // Centralizator Flotă Anvelope
  private classifyTireAxleRole(a: any): {
    tipAxa: 'TRACTIUNE' | 'DIRECTIE' | 'SEMIREMORCA' | 'ALTUL';
    categorieEfectiva: string;
  } {
    const cat = String(
      a?.vehicul?.categorieEnum || a?.istoricPermutari?.[0]?.vehicul?.categorieEnum || '',
    )
      .trim()
      .toUpperCase();
    const ax = Number(a?.pozitieAx?.numarAx || 0);
    const posCode = String(a?.pozitieAx?.codPozitie || '').toUpperCase();
    const permStr = (a?.istoricPermutari || [])
      .map((p: any) => `${p?.pozitieSursaCod || ''} ${p?.pozitieDestCod || ''}`)
      .join(' ')
      .toUpperCase();
    const dimNorm = String(a?.dimensiune || '').toUpperCase().replace(/\s+/g, '');

    let tipAxa: 'TRACTIUNE' | 'DIRECTIE' | 'SEMIREMORCA' | 'ALTUL' = 'ALTUL';
    if (cat === 'SEMIREMORCA' || cat === 'REMORCA') {
      tipAxa = 'SEMIREMORCA';
    } else if (cat === 'CAP_TRACTOR' && (ax === 2 || /\b2\//.test(permStr))) {
      tipAxa = 'TRACTIUNE';
    } else if (
      (cat === 'CAMION_8X4' || cat === 'BASCULANTA' || cat === 'CAMION_6X4') &&
      (ax === 3 || ax === 4 || /\b[34]\//.test(permStr))
    ) {
      tipAxa = 'TRACTIUNE';
    } else if (
      (dimNorm.includes('315/80R22.5') || dimNorm.includes('315/70R22.5')) &&
      (/\/(INT|EXT)/.test(posCode) || /\b[234]\/(STG|DR)\/(INT|EXT)/.test(permStr))
    ) {
      tipAxa = 'TRACTIUNE';
    } else if (
      (cat === 'CAP_TRACTOR' && (ax === 1 || /\b1\//.test(permStr))) ||
      ((cat === 'CAMION_8X4' || cat === 'BASCULANTA' || cat === 'CAMION_6X4') &&
        (ax === 1 || ax === 2 || /\b[12]\//.test(permStr)))
    ) {
      tipAxa = 'DIRECTIE';
    } else if (dimNorm.includes('385/65R22.5')) {
      tipAxa = 'SEMIREMORCA';
    }

    return { tipAxa, categorieEfectiva: cat };
  }

  async getFlotaAnvelope() {
    const anvelope = await this.prisma.anvelopa.findMany({
      include: {
        vehicul: true,
        pozitieAx: true,
        depozit: true,
        masuratori: { orderBy: { dataMasurare: 'desc' }, take: 1 },
        istoricPermutari: {
          select: {
            pozitieSursaCod: true,
            pozitieDestCod: true,
            vehicul: { select: { categorieEnum: true } },
          },
          orderBy: { dataPermutare: 'desc' },
          take: 3,
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return anvelope.map((a) => {
      const vContor = a.vehicul?.valoareContorCurent || 0;
      const isMth = isVehicleMth(a.vehicul?.tipMasurare);
      const baseMount = isMth ? Number(a.oreMontare || 0) : Number(a.kilometrajMontare || 0);
      const kmPeVehicul =
        a.stare === 'MONTATA' && baseMount > 0 && vContor > baseMount ? vContor - baseMount : 0;
      const totalKmRulati = Math.round((a.rulajTotalKm || 0) + kmPeVehicul);
      const esteKritica = totalKmRulati > 150000;
      const { tipAxa, categorieEfectiva } = this.classifyTireAxleRole(a);
      return {
        ...a,
        tipAxa,
        categorieVehiculEfectiva: categorieEfectiva,
        rulajTotalCalculat: totalKmRulati,
        uzuraPct: Math.min(100, Math.round((totalKmRulati / 150000) * 100)),
        esteKritica,
        vehiculNumarIntern: a.vehicul?.numarIntern || 'NEMONTATĂ',
        vehiculInmatriculare: a.vehicul?.numarInmatriculare || '-',
        pozitieCod: a.pozitieAx?.codPozitie || (a.depozit ? `STOC: ${a.depozit.nume}` : 'STOC'),
        depozitNume: a.depozit?.nume || 'Depozit Central',
      };
    });
  }

  async getHartaAxeVehicul(vehiculId: string) {
    let vehicul = await this.prisma.vehicul.findUnique({
      where: { id: vehiculId },
      include: {
        pozitiiAxe: {
          include: {
            anvelopa: {
              include: { masuratori: { orderBy: { dataMasurare: 'desc' } } },
            },
          },
          orderBy: [{ numarAx: 'asc' }, { codPozitie: 'asc' }],
        },
      },
    });

    if (!vehicul) throw new NotFoundException('Vehicul negăsit.');

    if (!vehicul.pozitiiAxe || vehicul.pozitiiAxe.length === 0) {
      const axe: Array<{ codPozitie: string; numarAx: number; descrierePozitie: string }> = [];
      const cat = vehicul.categorieEnum || 'CAP_TRACTOR';

      if (cat === 'BASCULANTA' || cat === 'CAMION_8X4') {
        axe.push(
          { codPozitie: '1/STG', numarAx: 1, descrierePozitie: 'Axa 1 Stânga' },
          { codPozitie: '1/DR', numarAx: 1, descrierePozitie: 'Axa 1 Dreapta' },
          { codPozitie: '2/STG', numarAx: 2, descrierePozitie: 'Axa 2 Stânga' },
          { codPozitie: '2/DR', numarAx: 2, descrierePozitie: 'Axa 2 Dreapta' },
          { codPozitie: '3/STG/EXT', numarAx: 3, descrierePozitie: 'Axa 3 Stânga Exterior' },
          { codPozitie: '3/STG/INT', numarAx: 3, descrierePozitie: 'Axa 3 Stânga Interior' },
          { codPozitie: '3/DR/INT', numarAx: 3, descrierePozitie: 'Axa 3 Dreapta Interior' },
          { codPozitie: '3/DR/EXT', numarAx: 3, descrierePozitie: 'Axa 3 Dreapta Exterior' },
          { codPozitie: '4/STG/EXT', numarAx: 4, descrierePozitie: 'Axa 4 Stânga Exterior' },
          { codPozitie: '4/STG/INT', numarAx: 4, descrierePozitie: 'Axa 4 Stânga Interior' },
          { codPozitie: '4/DR/INT', numarAx: 4, descrierePozitie: 'Axa 4 Dreapta Interior' },
          { codPozitie: '4/DR/EXT', numarAx: 4, descrierePozitie: 'Axa 4 Dreapta Exterior' }
        );
      } else if (cat === 'REMORCA' || cat === 'SEMIREMORCA') {
        axe.push(
          { codPozitie: '1/STG', numarAx: 1, descrierePozitie: 'Axa 1 Stânga' },
          { codPozitie: '1/DR', numarAx: 1, descrierePozitie: 'Axa 1 Dreapta' },
          { codPozitie: '2/STG', numarAx: 2, descrierePozitie: 'Axa 2 Stânga' },
          { codPozitie: '2/DR', numarAx: 2, descrierePozitie: 'Axa 2 Dreapta' },
          { codPozitie: '3/STG', numarAx: 3, descrierePozitie: 'Axa 3 Stânga' },
          { codPozitie: '3/DR', numarAx: 3, descrierePozitie: 'Axa 3 Dreapta' }
        );
      } else if (cat === 'VOLE_KOMATSU' || cat === 'VOLE_LIEBHERR' || cat === 'AUTOTURISM' || cat === 'AUTOUTILITARA') {
        axe.push(
          { codPozitie: '1/STG', numarAx: 1, descrierePozitie: 'Axa 1 Stânga' },
          { codPozitie: '1/DR', numarAx: 1, descrierePozitie: 'Axa 1 Dreapta' },
          { codPozitie: '2/STG', numarAx: 2, descrierePozitie: 'Axa 2 Stânga' },
          { codPozitie: '2/DR', numarAx: 2, descrierePozitie: 'Axa 2 Dreapta' }
        );
      } else {
        axe.push(
          { codPozitie: '1/STG', numarAx: 1, descrierePozitie: 'Axa 1 Stânga' },
          { codPozitie: '1/DR', numarAx: 1, descrierePozitie: 'Axa 1 Dreapta' },
          { codPozitie: '2/STG/EXT', numarAx: 2, descrierePozitie: 'Axa 2 Stânga Exterior' },
          { codPozitie: '2/STG/INT', numarAx: 2, descrierePozitie: 'Axa 2 Stânga Interior' },
          { codPozitie: '2/DR/INT', numarAx: 2, descrierePozitie: 'Axa 2 Dreapta Interior' },
          { codPozitie: '2/DR/EXT', numarAx: 2, descrierePozitie: 'Axa 2 Dreapta Exterior' }
        );
      }

      for (const a of axe) {
        await this.prisma.pozitieAx.upsert({
          where: { vehiculId_codPozitie: { vehiculId: vehicul.id, codPozitie: a.codPozitie } },
          update: {},
          create: { ...a, vehiculId: vehicul.id },
        });
      }

      vehicul = await this.prisma.vehicul.findUnique({
        where: { id: vehiculId },
        include: {
          pozitiiAxe: {
            include: {
              anvelopa: {
                include: { masuratori: { orderBy: { dataMasurare: 'desc' } } },
              },
            },
            orderBy: [{ numarAx: 'asc' }, { codPozitie: 'asc' }],
          },
        },
      }) as any;
    }

    const alerteGeometrie: string[] = [];

    return {
      vehiculId: vehicul.id,
      numarIntern: vehicul.numarIntern,
      numarInmatriculare: vehicul.numarInmatriculare,
      valoareContorCurent: vehicul.valoareContorCurent,
      tipMasurare: vehicul.tipMasurare,
      pozitiiAxe: vehicul.pozitiiAxe,
      alerteGeometrie,
    };
  }

  async inregistreazaMasurare(data: {
    anvelopaId: string;
    adancimeProfilMm: number;
    tehnician: string;
  }) {
    const anvelopa = await this.prisma.anvelopa.findUnique({
      where: { id: data.anvelopaId },
      include: { vehicul: true },
    });
    if (!anvelopa) throw new NotFoundException('Anvelopa nu există.');

    const rulajParcurs = anvelopa.vehicul
      ? Math.max(1, anvelopa.vehicul.valoareContorCurent - (anvelopa.kilometrajMontare || 0))
      : Math.max(1, anvelopa.rulajTotalKm);

    const uzuraTotalaMm = Math.max(0.1, anvelopa.adancimeInitialaMm - Number(data.adancimeProfilMm));
    const rataUzuraPer10k = (uzuraTotalaMm / rulajParcurs) * 10000;

    const limitaSiguranta = 3.0;
    const profilUtilizabilMm = Math.max(0, Number(data.adancimeProfilMm) - limitaSiguranta);
    const kmRamasiEstimati = rataUzuraPer10k > 0 ? (profilUtilizabilMm / (rataUzuraPer10k / 10000)) : 99999;

    await this.prisma.anvelopa.update({
      where: { id: data.anvelopaId },
      data: {
        adancimeCurentaMm: Number(data.adancimeProfilMm),
        rulajTotalKm: rulajParcurs,
      },
    });

    const masurare = await this.prisma.masurareUzuraAnvelopa.create({
      data: {
        anvelopaId: data.anvelopaId,
        valoareContor: anvelopa.vehicul ? anvelopa.vehicul.valoareContorCurent : 0,
        adancimeProfilMm: Number(data.adancimeProfilMm),
        rataUzuraPer10k: Number(rataUzuraPer10k.toFixed(2)),
        kmRamasiEstimati: Number(kmRamasiEstimati.toFixed(0)),
        tehnician: data.tehnician,
      },
    });

    if (anvelopa.vehicul) {
      await this.prisma.istoricContorVehicul.create({
        data: {
          vehiculId: anvelopa.vehicul.id,
          valoareContor: anvelopa.vehicul.valoareContorCurent,
          dataInregistrare: new Date(),
          sursa: 'ANVELOPE_MĂSURARE',
          operator: data.tehnician || 'Tehnician Anvelope',
          observatii: `Măsurătoare uzură profil anvelopă ${anvelopa.serieAnvelopa} (${anvelopa.marca}): ${data.adancimeProfilMm} mm`,
        },
      });
    }

    return {
      masurare,
      rataUzuraPer10k: Number(rataUzuraPer10k.toFixed(2)),
      kmRamasiEstimati: Number(kmRamasiEstimati.toFixed(0)),
    };
  }

  async monteazaAnvelopa(data: {
    anvelopaId?: string;
    articolStocId?: string;
    pozitieAxId: string;
    serieAnvelopa?: string;
    codDot?: string;
    marca?: string;
    model?: string;
    dimensiune?: string;
    adancimeInitialaMm?: number;
    adancimeCurentaMm?: number;
    pretAchizitie?: number;
    valoareContor?: number;
    dataMontare?: string;
    actiuneAnvelopaVeche?: 'DEMONTARE_IN_STOC' | 'CASARE_STOC';
    operator?: string;
    observatii?: string;
    allowMountedPermutation?: boolean;
  }) {
    if (!data.anvelopaId && !data.articolStocId) {
      throw new BadRequestException('Trebuie să specificați o anvelopă sau un articol din stoc!');
    }

    return this.prisma.$transaction(async (tx) => {
      const pozitie = await tx.pozitieAx.findUnique({
        where: { id: data.pozitieAxId },
        include: { vehicul: true, anvelopa: true },
      });
      if (!pozitie) throw new NotFoundException('Poziția pe axă nu există.');

      // Validăm anvelopa / articolul sursă ÎNAINTE de a demonta eventuala anvelopă de pe poziție!
      let anvelopaExistenta: any = null;
      let artSursa: any = null;

      if (data.anvelopaId) {
        anvelopaExistenta = await tx.anvelopa.findUnique({
          where: { id: data.anvelopaId },
          include: { vehicul: true, pozitieAx: true },
        });
        if (!anvelopaExistenta) {
          throw new NotFoundException('Anvelopa selectată nu a fost găsită.');
        }
        if (!data.allowMountedPermutation && anvelopaExistenta.stare !== 'IN_STOC') {
          throw new BadRequestException(
            `Anvelopa "${anvelopaExistenta.serieAnvelopa}" nu este disponibilă în stoc (stare curentă: ${anvelopaExistenta.stare}${anvelopaExistenta.vehicul ? `, montată pe ${anvelopaExistenta.vehicul.numarIntern}` : ''}).`,
          );
        }
        if (data.allowMountedPermutation && anvelopaExistenta.stare === 'CASATA') {
          throw new BadRequestException('O anvelopă casată nu poate fi montată sau permutată pe axă.');
        }
        if (data.allowMountedPermutation && anvelopaExistenta.pozitieAxId === pozitie.id) {
          throw new BadRequestException('Anvelopa este deja montată pe această poziție de axă.');
        }
      } else if (data.articolStocId) {
        artSursa = await tx.articolStoc.findUnique({
          where: { id: data.articolStocId },
        });
        if (!artSursa) throw new NotFoundException('Articolul de stoc nu a fost găsit.');
        if (Number(artSursa.stocCurent || 0) < 1) {
          throw new BadRequestException(`Stoc epuizat pentru articolul "${artSursa.denumire}"!`);
        }
      }

      const vehicul = pozitie.vehicul;
      const vehIsMth = isVehicleMth(vehicul?.tipMasurare);
      const vehTip: 'KM' | 'MTH' = vehIsMth ? 'MTH' : 'KM';
      const dataMontareFinal = data.dataMontare ? new Date(data.dataMontare) : new Date();
      const mecanic = data.operator || 'Mecanic Atelier';

      const hasManualContor =
        data.valoareContor !== undefined &&
        data.valoareContor !== null &&
        String(data.valoareContor).trim() !== '' &&
        Number(data.valoareContor) > 0;

      let valoareContorFinal = 0;
      let sursaContorFinal: SursaContor = 'NESPECIFICAT';
      let sursaContorDetaliiFinal: string | null = null;
      let insertedAuthenticAnchor = false;

      if (hasManualContor) {
        valoareContorFinal = Number(data.valoareContor);
        sursaContorFinal = 'MANUAL';
        sursaContorDetaliiFinal = null;

        if (vehicul) {
          if (valoareContorFinal >= Number(vehicul.valoareContorCurent || 0)) {
            await tx.vehicul.update({
              where: { id: vehicul.id },
              data: {
                valoareContorCurent: valoareContorFinal,
                dataInregistrareContor: dataMontareFinal,
              },
            });
          }

          await tx.istoricContorVehicul.create({
            data: {
              vehiculId: vehicul.id,
              tipContor: vehTip,
              valoareContor: valoareContorFinal,
              dataInregistrare: dataMontareFinal,
              sursa: 'MONTARE_ANVELOPA',
              operator: mecanic,
              observatii: `Montare anvelopă pe axa ${pozitie.numarAx} poz. ${pozitie.codPozitie}`,
            },
          });
          insertedAuthenticAnchor = true;
        }
      } else if (vehicul) {
        // Necompletat: NU scriem în IstoricContorVehicul și NU suprascriem Vehicul; estimăm / interpolăm la dataMontareFinal
        const est = await resolveCounterForVehicleAtDate(tx, vehicul.id, dataMontareFinal, vehTip);
        valoareContorFinal = est.valoare;
        sursaContorFinal = est.sursaContor;
        sursaContorDetaliiFinal = est.detalii;
      }

      // Dacă există deja o anvelopă veche pe poziție (alta decât cea care se permută), executăm acțiunea de schimb
      if (pozitie.anvelopa && pozitie.anvelopa.id !== data.anvelopaId) {
        const vechea = pozitie.anvelopa;
        const actiune = data.actiuneAnvelopaVeche || 'DEMONTARE_IN_STOC';
        const prevMountVeche = vehIsMth
          ? Number(vechea.oreMontare || 0)
          : Number(vechea.kilometrajMontare || 0);
        const deltaVeche =
          prevMountVeche > 0 && valoareContorFinal > prevMountVeche
            ? Math.round(valoareContorFinal - prevMountVeche)
            : 0;
        const rulajVecheNou = (vechea.rulajTotalKm || 0) + deltaVeche;

        if (actiune === 'CASARE_STOC') {
          await tx.anvelopa.update({
            where: { id: vechea.id },
            data: {
              stare: 'CASATA',
              vehiculId: null,
              pozitieAxId: null,
              depozitId: null,
              kilometrajMontare: null,
              oreMontare: null,
              sursaContorMontare: 'NESPECIFICAT',
              sursaContorMontareDetalii: null,
              rulajTotalKm: rulajVecheNou,
            },
          });

          await tx.istoricPermutareAnvelopa.create({
            data: {
              anvelopaId: vechea.id,
              vehiculId: pozitie.vehiculId,
              pozitieSursaCod: pozitie.codPozitie,
              pozitieDestCod: 'CASATĂ / DEȘEU',
              valoareContor: valoareContorFinal,
              sursaContor: sursaContorFinal,
              sursaContorDetalii: sursaContorDetaliiFinal,
              dataPermutare: dataMontareFinal,
              operator: mecanic,
              observatii: data.observatii
                ? `Demontată & casată: ${data.observatii}`
                : 'Demontată & casată definitiv din stoc la montare anvelopă',
            },
          });
        } else {
          await tx.anvelopa.update({
            where: { id: vechea.id },
            data: {
              stare: 'IN_STOC',
              vehiculId: null,
              pozitieAxId: null,
              depozitId: (data as any).depozitId || null,
              kilometrajMontare: null,
              oreMontare: null,
              sursaContorMontare: 'NESPECIFICAT',
              sursaContorMontareDetalii: null,
              rulajTotalKm: rulajVecheNou,
            },
          });

          await tx.istoricPermutareAnvelopa.create({
            data: {
              anvelopaId: vechea.id,
              vehiculId: pozitie.vehiculId,
              pozitieSursaCod: pozitie.codPozitie,
              pozitieDestCod: 'STOC_REZERVĂ',
              valoareContor: valoareContorFinal,
              sursaContor: sursaContorFinal,
              sursaContorDetalii: sursaContorDetaliiFinal,
              dataPermutare: dataMontareFinal,
              operator: mecanic,
              observatii: data.observatii
                ? `Demontată în stoc: ${data.observatii}`
                : 'Demontată în stoc ca anvelopă de rezervă la montare anvelopă',
            },
          });
        }
      }

      // Cazul 1 (fallback legacy): Montare dintr-un ArticolStoc cu scădere FIFO atomică
      if (artSursa) {
        const loturi = await tx.intrareStoc.findMany({
          where: {
            articolStocId: artSursa.id,
            cantitateIntrata: { gt: 0 },
            OR: [{ cantitateRamasa: { gt: 0 } }, { cantitateRamasa: null }],
          },
          orderBy: [{ dataFactura: 'asc' }, { createdAt: 'asc' }],
        });

        let toDeduct = 1;
        let consumedLot: any = null;
        for (const lot of loturi) {
          if (toDeduct <= 0.0001) break;
          const lotRem =
            lot.cantitateRamasa !== null && lot.cantitateRamasa !== undefined
              ? Number(lot.cantitateRamasa)
              : Number(lot.cantitateIntrata);
          if (lotRem <= 0) continue;
          const take = Math.min(toDeduct, lotRem);
          await tx.intrareStoc.update({
            where: { id: lot.id },
            data: { cantitateRamasa: Math.max(0, Number((lotRem - take).toFixed(4))) },
          });
          if (!consumedLot) consumedLot = lot;
          toDeduct = Number((toDeduct - take).toFixed(4));
        }

        await tx.articolStoc.update({
          where: { id: artSursa.id },
          data: { stocCurent: Math.max(0, Number((Number(artSursa.stocCurent) - 1).toFixed(4))) },
        });

        const serieGen = data.serieAnvelopa?.trim() || `${artSursa.codArticol}-${Date.now().toString().slice(-6)}`;
        const marca = data.marca || parseTireMarca(artSursa.denumire, 'BENCHMARK');
        const model = data.model || parseTireModel(artSursa.denumire, 'Model Stoc');
        const dimensiune = data.dimensiune || parseTireDimensiune(artSursa.denumire, '315/80R22.5');

        const anvelopaFinal = await tx.anvelopa.create({
          data: {
            codDot: data.codDot?.trim() || 'DOT-2026',
            serieAnvelopa: serieGen,
            marca,
            model,
            dimensiune,
            adancimeInitialaMm: 0,
            adancimeCurentaMm: 0,
            pretAchizitie: Number(data.pretAchizitie || consumedLot?.pretUnitar || artSursa.pretUnitar || 0),
            furnizor: consumedLot?.furnizor || null,
            numarFactura: consumedLot?.numarFactura || null,
            dataFactura: consumedLot?.dataFactura || null,
            stare: 'MONTATA',
            depozitId: null,
            vehiculId: pozitie.vehiculId,
            pozitieAxId: pozitie.id,
            kilometrajMontare: vehIsMth ? 0 : valoareContorFinal,
            oreMontare: vehIsMth ? valoareContorFinal : 0,
            sursaContorMontare: sursaContorFinal,
            sursaContorMontareDetalii: sursaContorDetaliiFinal,
          },
        });

        await tx.istoricPermutareAnvelopa.create({
          data: {
            anvelopaId: anvelopaFinal.id,
            vehiculId: pozitie.vehiculId,
            pozitieSursaCod: `STOC: ${artSursa.codArticol}`,
            pozitieDestCod: pozitie.codPozitie,
            valoareContor: valoareContorFinal,
            sursaContor: sursaContorFinal,
            sursaContorDetalii: sursaContorDetaliiFinal,
            dataPermutare: dataMontareFinal,
            operator: mecanic,
            observatii:
              data.observatii ||
              `Montată din stoc marfă (${artSursa.denumire}) pe axa ${pozitie.numarAx} poz. ${pozitie.codPozitie}`,
          },
        });

        if (insertedAuthenticAnchor && vehicul) {
          await recalculateInterpolatedCountersForVehicle(tx, vehicul.id, vehTip);
        }

        return anvelopaFinal;
      }

      // Cazul 2: Montare dintr-o Anvelopă existentă din Magazie Anvelope (stare IN_STOC) sau permutare montată
      const pozitieSursaLabel =
        anvelopaExistenta.stare === 'MONTATA' && anvelopaExistenta.pozitieAx?.codPozitie
          ? anvelopaExistenta.pozitieAx.codPozitie
          : 'STOC_REZERVĂ';

      let rulajTotalActualizat = anvelopaExistenta.rulajTotalKm || 0;
      if (anvelopaExistenta.stare === 'MONTATA') {
        const prevIsMth = isVehicleMth(anvelopaExistenta.vehicul?.tipMasurare);
        const prevMountCounter = prevIsMth
          ? Number(anvelopaExistenta.oreMontare || 0)
          : Number(anvelopaExistenta.kilometrajMontare || 0);
        const endCounter =
          anvelopaExistenta.vehiculId === pozitie.vehiculId
            ? valoareContorFinal
            : Number(anvelopaExistenta.vehicul?.valoareContorCurent || 0);
        const deltaPerm =
          prevMountCounter > 0 && endCounter > prevMountCounter
            ? Math.round(endCounter - prevMountCounter)
            : 0;
        rulajTotalActualizat += deltaPerm;
      }

      const anvelopaFinal = await tx.anvelopa.update({
        where: { id: anvelopaExistenta.id },
        data: {
          stare: 'MONTATA',
          vehiculId: pozitie.vehiculId,
          pozitieAxId: pozitie.id,
          depozitId: null,
          serieAnvelopa: data.serieAnvelopa?.trim() || anvelopaExistenta.serieAnvelopa,
          codDot: data.codDot?.trim() || anvelopaExistenta.codDot,
          kilometrajMontare: vehIsMth ? 0 : valoareContorFinal,
          oreMontare: vehIsMth ? valoareContorFinal : 0,
          sursaContorMontare: sursaContorFinal,
          sursaContorMontareDetalii: sursaContorDetaliiFinal,
          rulajTotalKm: rulajTotalActualizat,
        },
      });

      await tx.istoricPermutareAnvelopa.create({
        data: {
          anvelopaId: anvelopaFinal.id,
          vehiculId: pozitie.vehiculId,
          pozitieSursaCod: pozitieSursaLabel,
          pozitieDestCod: pozitie.codPozitie,
          valoareContor: valoareContorFinal,
          sursaContor: sursaContorFinal,
          sursaContorDetalii: sursaContorDetaliiFinal,
          dataPermutare: dataMontareFinal,
          operator: mecanic,
          observatii:
            data.observatii ||
            `Montată din stoc rezervă pe axa ${pozitie.numarAx} poz. ${pozitie.codPozitie}`,
        },
      });

      if (insertedAuthenticAnchor && vehicul) {
        await recalculateInterpolatedCountersForVehicle(tx, vehicul.id, vehTip);
      }

      return anvelopaFinal;
    });
  }

  async permutaAnvelopa(data: { anvelopaId: string; pozitieNouaAxId: string }) {
    return this.monteazaAnvelopa({
      anvelopaId: data.anvelopaId,
      pozitieAxId: data.pozitieNouaAxId,
      allowMountedPermutation: true,
    });
  }

  // Execută Permutare Vizuală între 2 Poziții cu Salvare Istoric
  async executaPermutareIntrePozitii(data: {
    pozitieAId: string;
    pozitieBId: string;
    valoareContor?: number;
    tehnician?: string;
    operator?: string;
    mecanic?: string;
    dataPermutare?: string;
    data?: string;
    observatii?: string;
  }) {
    const pozA = await this.prisma.pozitieAx.findUnique({ where: { id: data.pozitieAId }, include: { anvelopa: true, vehicul: true } });
    const pozB = await this.prisma.pozitieAx.findUnique({ where: { id: data.pozitieBId }, include: { anvelopa: true, vehicul: true } });

    if (!pozA || !pozB) throw new NotFoundException('Una sau ambele poziții pe axă nu au fost găsite.');

    const anvelopaA = pozA.anvelopa;
    const anvelopaB = pozB.anvelopa;
    const vehicul = pozA.vehicul || pozB.vehicul;
    const vehIsMth = isVehicleMth(vehicul?.tipMasurare);
    const vehTip: 'KM' | 'MTH' = vehIsMth ? 'MTH' : 'KM';
    const operator = data.operator || data.tehnician || data.mecanic || 'Mecanic Atelier';
    const dataPermutare = data.dataPermutare || data.data ? new Date(data.dataPermutare || data.data!) : new Date();

    const hasManualContor =
      data.valoareContor !== undefined &&
      data.valoareContor !== null &&
      String(data.valoareContor).trim() !== '' &&
      Number(data.valoareContor) > 0;

    let valoareContor = 0;
    let sursaContorPerm: SursaContor = 'NESPECIFICAT';
    let sursaDetaliiPerm: string | null = null;
    let insertedAuthenticAnchor = false;

    if (hasManualContor) {
      valoareContor = Number(data.valoareContor);
      sursaContorPerm = 'MANUAL';
      sursaDetaliiPerm = null;

      if (vehicul) {
        if (valoareContor >= Number(vehicul.valoareContorCurent || 0)) {
          await this.prisma.vehicul.update({
            where: { id: vehicul.id },
            data: {
              valoareContorCurent: valoareContor,
              dataInregistrareContor: dataPermutare,
            },
          });
        }

        await this.prisma.istoricContorVehicul.create({
          data: {
            vehiculId: vehicul.id,
            tipContor: vehTip,
            valoareContor,
            dataInregistrare: dataPermutare,
            sursa: 'ANVELOPE',
            operator,
            observatii: `Rotire anvelope ${pozA.codPozitie} ${pozB.codPozitie}`,
          },
        });
        insertedAuthenticAnchor = true;
      }
    } else if (vehicul) {
      const est = await resolveCounterForVehicleAtDate(this.prisma, vehicul.id, dataPermutare, vehTip);
      valoareContor = est.valoare;
      sursaContorPerm = est.sursaContor;
      sursaDetaliiPerm = est.detalii;
    }

    // 1. Detașare temporară a ambelor anvelope pentru a evita Unique Constraint pe pozitieAxId
    if (anvelopaA) {
      await this.prisma.anvelopa.update({
        where: { id: anvelopaA.id },
        data: { pozitieAxId: null },
      });
    }
    if (anvelopaB) {
      await this.prisma.anvelopa.update({
        where: { id: anvelopaB.id },
        data: { pozitieAxId: null },
      });
    }

    // 2. Re-atașare pe pozițiile inversate
    if (anvelopaA) {
      await this.prisma.anvelopa.update({
        where: { id: anvelopaA.id },
        data: {
          pozitieAxId: pozB.id,
          ...(hasManualContor
            ? {
                kilometrajMontare: vehIsMth ? 0 : valoareContor,
                oreMontare: vehIsMth ? valoareContor : 0,
                sursaContorMontare: 'MANUAL',
                sursaContorMontareDetalii: null,
              }
            : {}),
        },
      });

      await this.prisma.istoricPermutareAnvelopa.create({
        data: {
          anvelopaId: anvelopaA.id,
          vehiculId: pozA.vehiculId,
          pozitieSursaCod: pozA.codPozitie,
          pozitieDestCod: pozB.codPozitie,
          valoareContor,
          sursaContor: sursaContorPerm,
          sursaContorDetalii: sursaDetaliiPerm,
          operator,
          dataPermutare,
          observatii: data.observatii || `Permutare roată de pe ${pozA.codPozitie} pe ${pozB.codPozitie}`,
        },
      });
      await recalculateTireMileageFromHistory(this.prisma, anvelopaA.id);
    }

    if (anvelopaB) {
      await this.prisma.anvelopa.update({
        where: { id: anvelopaB.id },
        data: {
          pozitieAxId: pozA.id,
          ...(hasManualContor
            ? {
                kilometrajMontare: vehIsMth ? 0 : valoareContor,
                oreMontare: vehIsMth ? valoareContor : 0,
                sursaContorMontare: 'MANUAL',
                sursaContorMontareDetalii: null,
              }
            : {}),
        },
      });

      await this.prisma.istoricPermutareAnvelopa.create({
        data: {
          anvelopaId: anvelopaB.id,
          vehiculId: pozB.vehiculId,
          pozitieSursaCod: pozB.codPozitie,
          pozitieDestCod: pozA.codPozitie,
          valoareContor,
          sursaContor: sursaContorPerm,
          sursaContorDetalii: sursaDetaliiPerm,
          operator,
          dataPermutare,
          observatii: data.observatii || `Permutare roată de pe ${pozB.codPozitie} pe ${pozA.codPozitie}`,
        },
      });
      await recalculateTireMileageFromHistory(this.prisma, anvelopaB.id);
    }

    if (insertedAuthenticAnchor && vehicul) {
      await recalculateInterpolatedCountersForVehicle(this.prisma, vehicul.id, vehTip);
    }

    return {
      mesaj: ` Permutare roți executată și ÎNREGISTRATĂ ÎN ISTORIC! Poz. ${pozA.codPozitie}  ${pozB.codPozitie} la contorul ${valoareContor} ${vehicul?.tipMasurare || 'KM'}.`,
      pozitieA: pozA.codPozitie,
      pozitieB: pozB.codPozitie,
      valoareContor,
    };
  }

  async demonteazaInStoc(anvelopaId: string, data?: {
    actiune?: 'DEMONTARE_IN_STOC' | 'CASARE_DIRECTA' | 'RESAPARE';
    depozitId?: string;
    motivCasare?: string;
    operator?: string;
    valoareContor?: number;
    dataDemontare?: string;
    observatii?: string;
  }) {
    const anvelopa = await this.prisma.anvelopa.findUnique({
      where: { id: anvelopaId },
      include: { pozitieAx: true, vehicul: true },
    });
    if (!anvelopa) throw new NotFoundException('Anvelopa nu există.');

    let depozitSelectat: any = null;
    if (data?.depozitId) {
      depozitSelectat = await this.prisma.depozit.findUnique({
        where: { id: data.depozitId },
      });
    }

    const codPozitie = anvelopa.pozitieAx?.codPozitie || 'NEMONTATA';
    const vehicul = anvelopa.vehicul;
    const vehIsMth = isVehicleMth(vehicul?.tipMasurare);
    const vehTip: 'KM' | 'MTH' = vehIsMth ? 'MTH' : 'KM';
    const kmMontare = vehIsMth ? (anvelopa.oreMontare || 0) : (anvelopa.kilometrajMontare || 0);
    const dataDemontare = data?.dataDemontare ? new Date(data.dataDemontare) : new Date();
    const operator = data?.operator || 'Mecanic Atelier';

    const hasManualContor =
      data?.valoareContor !== undefined &&
      data?.valoareContor !== null &&
      String(data.valoareContor).trim() !== '' &&
      Number(data.valoareContor) > 0;

    let kmDemontare = 0;
    let sursaDemontare: SursaContor = 'NESPECIFICAT';
    let sursaDemontareDetalii: string | null = null;
    let insertedAuthenticAnchor = false;

    if (hasManualContor) {
      kmDemontare = Number(data!.valoareContor);
      sursaDemontare = 'MANUAL';
      sursaDemontareDetalii = null;
      if (vehicul && kmDemontare >= Number(vehicul.valoareContorCurent || 0)) {
        await this.prisma.vehicul.update({
          where: { id: vehicul.id },
          data: {
            valoareContorCurent: kmDemontare,
            dataInregistrareContor: dataDemontare,
          },
        });
      }
    } else if (vehicul) {
      const est = await resolveCounterForVehicleAtDate(this.prisma, vehicul.id, dataDemontare, vehTip);
      kmDemontare = est.valoare;
      sursaDemontare = est.sursaContor;
      sursaDemontareDetalii = est.detalii;
    }

    // Calcul precis al kilometrilor rulați în această perioadă de montaj
    const deltaKm = kmMontare > 0 && kmDemontare > kmMontare ? Math.round(kmDemontare - kmMontare) : 0;
    const rulajTotalNou = (anvelopa.rulajTotalKm || 0) + deltaKm;

    const actiune = data?.actiune || 'DEMONTARE_IN_STOC';
    let stareNoua = 'IN_STOC';
    let pozitieDest = depozitSelectat ? `STOC (${depozitSelectat.nume})` : 'STOC_DEPOZIT';
    let observatiiFinale = data?.observatii || '';
    let finalDepozitId: string | null = null;

    if (actiune === 'CASARE_DIRECTA') {
      stareNoua = 'CASATA';
      const motivNume = data?.motivCasare || 'UZURA_FINITA';
      pozitieDest = `CASATĂ / DEȘEU (${motivNume})`;
      observatiiFinale = `[CASATĂ - ${motivNume}] ${observatiiFinale} (Rulaj pe ${vehicul?.numarIntern || 'Vehicul'}: +${deltaKm} KM, Rulaj Total: ${rulajTotalNou} KM)`;
      finalDepozitId = null;
    } else if (actiune === 'RESAPARE') {
      stareNoua = 'RESAPATA';
      pozitieDest = 'TRIMIS LA REȘAPARE';
      observatiiFinale = `[REȘAPARE] ${observatiiFinale} (Rulaj pe ${vehicul?.numarIntern || 'Vehicul'}: +${deltaKm} KM)`;
      finalDepozitId = null;
    } else {
      stareNoua = 'IN_STOC';
      finalDepozitId = data?.depozitId || null;
      const depNumeText = depozitSelectat ? `în ${depozitSelectat.nume}` : 'în stoc';
      observatiiFinale = observatiiFinale 
        ? `${observatiiFinale} (Demontată ${depNumeText}, Rulaj pe ${vehicul?.numarIntern || 'Vehicul'}: +${deltaKm} KM)`
        : `Demontată ${depNumeText}. Rulaj pe vehicul: +${deltaKm} KM (de la ${kmMontare} la ${kmDemontare} KM)`;
    }

    await this.prisma.anvelopa.update({
      where: { id: anvelopaId },
      data: {
        stare: stareNoua,
        vehiculId: null,
        pozitieAxId: null,
        kilometrajMontare: null,
        oreMontare: null,
        sursaContorMontare: 'NESPECIFICAT',
        sursaContorMontareDetalii: null,
        depozitId: finalDepozitId,
        rulajTotalKm: rulajTotalNou,
      },
    });

    if (vehicul) {
      // 1. Înregistrare în istoricul de permutări / montaj al anvelopei
      await this.prisma.istoricPermutareAnvelopa.create({
        data: {
          anvelopaId: anvelopa.id,
          vehiculId: vehicul.id,
          pozitieSursaCod: codPozitie,
          pozitieDestCod: pozitieDest,
          valoareContor: kmDemontare,
          sursaContor: sursaDemontare,
          sursaContorDetalii: sursaDemontareDetalii,
          operator,
          dataPermutare: dataDemontare,
          observatii: observatiiFinale,
        },
      });

      // 2. Înregistrare în auditul contorului vehiculului EXCLUSIV dacă utilizatorul a introdus manual valoarea
      if (hasManualContor && kmDemontare > 0) {
        await this.prisma.istoricContorVehicul.create({
          data: {
            vehiculId: vehicul.id,
            tipContor: vehTip,
            valoareContor: kmDemontare,
            dataInregistrare: dataDemontare,
            sursa: 'ANVELOPE',
            operator,
            observatii: actiune === 'CASARE_DIRECTA' 
              ? `Casare / Deșeu anvelopă ${anvelopa.marca} (${anvelopa.serieAnvelopa}) de pe poziția ${codPozitie}`
              : `Demontare anvelopă ${anvelopa.marca} (${anvelopa.serieAnvelopa}) de pe poziția ${codPozitie} -> ${pozitieDest}`,
          },
        });
        insertedAuthenticAnchor = true;
      }

      if (insertedAuthenticAnchor) {
        await recalculateInterpolatedCountersForVehicle(this.prisma, vehicul.id, vehTip);
      }
    }

    const mesaj = actiune === 'CASARE_DIRECTA'
      ? ` Anvelopa ${anvelopa.marca} (${anvelopa.serieAnvelopa}) a fost casată definitiv (Stare: CASATĂ) și transmisă în Rapoarte & Analitică! Rulaj final atins: ${rulajTotalNou} KM.`
      : ` Anvelopa ${anvelopa.marca} (${anvelopa.serieAnvelopa}) a fost demontată cu succes în ${depozitSelectat ? depozitSelectat.nume : 'Stoc Depozit'}! (+${deltaKm} KM adăugați la rulaj).`;

    return {
      mesaj,
      deltaKm,
      rulajTotalKm: rulajTotalNou,
      stare: stareNoua,
      depozit: depozitSelectat,
    };
  }

  async getAnaliticaCasariAnvelope() {
    const anvelopeCasate = await this.prisma.anvelopa.findMany({
      where: { stare: 'CASATA' },
      include: {
        istoricPermutari: {
          include: { vehicul: true },
          orderBy: { dataPermutare: 'desc' },
        },
      },
    });

    const totalCasate = anvelopeCasate.length;
    let costPierdutTotal = 0;
    let rulajTotalToateCasate = 0;

    const motiveCount: Record<string, number> = {
      EXPLOZIE_PUNCTURA: 0,
      UZURA_FINITA: 0,
      TAIETURA_STRUCTURA: 0,
      UZURA_NEUNIFORMA: 0,
      ALTELE: 0,
    };

    const marciStat: Record<string, { count: number; costTotal: number; rulajTotal: number; explozii: number }> = {};

    const listaDetaliata = anvelopeCasate.map((a) => {
      costPierdutTotal += a.pretAchizitie || 0;
      rulajTotalToateCasate += a.rulajTotalKm || 0;

      const marca = a.marca.toUpperCase();
      if (!marciStat[marca]) {
        marciStat[marca] = { count: 0, costTotal: 0, rulajTotal: 0, explozii: 0 };
      }
      marciStat[marca].count += 1;
      marciStat[marca].costTotal += a.pretAchizitie || 0;
      marciStat[marca].rulajTotal += a.rulajTotalKm || 0;

      const ultimulEveniment = a.istoricPermutari[0];
      const observatii = ultimulEveniment?.observatii || '';
      let motivDetectat = 'UZURA_FINITA';
      if (observatii.includes('EXPLOZIE_PUNCTURA') || observatii.includes('Explozie') || ultimulEveniment?.pozitieDestCod?.includes('EXPLOZIE')) {
        motivDetectat = 'EXPLOZIE_PUNCTURA';
        motiveCount.EXPLOZIE_PUNCTURA += 1;
        marciStat[marca].explozii += 1;
      } else if (observatii.includes('TAIETURA') || ultimulEveniment?.pozitieDestCod?.includes('TAIETURA')) {
        motivDetectat = 'TAIETURA_STRUCTURA';
        motiveCount.TAIETURA_STRUCTURA += 1;
      } else if (observatii.includes('UZURA_NEUNIFORMA') || ultimulEveniment?.pozitieDestCod?.includes('NEUNIFORMA')) {
        motivDetectat = 'UZURA_NEUNIFORMA';
        motiveCount.UZURA_NEUNIFORMA += 1;
      } else if (observatii.includes('ALTELE')) {
        motivDetectat = 'ALTELE';
        motiveCount.ALTELE += 1;
      } else {
        motivDetectat = 'UZURA_FINITA';
        motiveCount.UZURA_FINITA += 1;
      }

      const tcoKmRealizat = a.rulajTotalKm > 0 ? ((a.pretAchizitie / (a.rulajTotalKm / 1000))) : a.pretAchizitie;

      return {
        id: a.id,
        serieAnvelopa: a.serieAnvelopa,
        marca: a.marca,
        model: a.model,
        dimensiune: a.dimensiune,
        pretAchizitie: a.pretAchizitie,
        rulajFinalKm: a.rulajTotalKm,
        costPer1000KmRealizat: Number(tcoKmRealizat.toFixed(2)),
        dataCasare: ultimulEveniment?.dataPermutare || a.updatedAt,
        vehiculUltim: ultimulEveniment?.vehicul?.numarIntern || '-',
        vehiculInmatriculare: ultimulEveniment?.vehicul?.numarInmatriculare || '-',
        operator: ultimulEveniment?.operator || 'Atelier',
        motivCasare: motivDetectat,
        observatii: ultimulEveniment?.observatii || a.stare,
      };
    });

    const statisticiMarci = Object.entries(marciStat).map(([marca, data]) => ({
      marca,
      numarCasate: data.count,
      explozii: data.explozii,
      rataExplozii: Number(((data.explozii / data.count) * 100).toFixed(1)),
      rulajMediuFinalKm: Number((data.rulajTotal / data.count).toFixed(0)),
      costMediu: Number((data.costTotal / data.count).toFixed(2)),
    }));

    return {
      totalCasate,
      costPierdutTotal: Number(costPierdutTotal.toFixed(2)),
      rulajMediuToateCasate: totalCasate > 0 ? Number((rulajTotalToateCasate / totalCasate).toFixed(0)) : 0,
      motiveCount,
      statisticiMarci,
      listaDetaliata,
    };
  }

  async getIstoricCompletAnvelopa(anvelopaId: string) {
    const anvelopa = await this.prisma.anvelopa.findUnique({
      where: { id: anvelopaId },
      include: {
        vehicul: true,
        pozitieAx: true,
        istoricPermutari: {
          include: { vehicul: true },
          orderBy: { dataPermutare: 'desc' },
        },
      },
    });

    if (!anvelopa) throw new NotFoundException('Anvelopa nu a fost găsită.');

    let kmRulatiCurenti = 0;
    if (anvelopa.stare === 'MONTATA' && anvelopa.vehicul) {
      const kmStart = anvelopa.kilometrajMontare || 0;
      const kmAcum = anvelopa.vehicul.valoareContorCurent || 0;
      kmRulatiCurenti = kmAcum > kmStart ? (kmAcum - kmStart) : 0;
    }

    const rulajTotalCalculat = anvelopa.rulajTotalKm + kmRulatiCurenti;

    return {
      anvelopa: {
        ...anvelopa,
        rulajTotalCalculat,
        kmRulatiCurenti,
      },
      istoric: anvelopa.istoricPermutari.map((item) => ({
        id: item.id,
        dataPermutare: item.dataPermutare,
        vehiculId: item.vehiculId,
        vehiculNumarIntern: item.vehicul?.numarIntern || '-',
        vehiculInmatriculare: item.vehicul?.numarInmatriculare || '-',
        vehiculMarcaModel: `${item.vehicul?.marca || ''} ${item.vehicul?.model || ''}`.trim(),
        pozitieSursaCod: item.pozitieSursaCod,
        pozitieDestCod: item.pozitieDestCod,
        valoareContor: item.valoareContor,
        operator: item.operator || 'Atelier',
        observatii: item.observatii,
      })),
    };
  }

  async getIstoricPermutari(vehiculId?: string) {
    const where: any = {};
    if (vehiculId) where.vehiculId = vehiculId;

    const istoric = await this.prisma.istoricPermutareAnvelopa.findMany({
      where,
      include: {
        anvelopa: true,
        vehicul: true,
      },
      orderBy: { dataPermutare: 'desc' },
    });

    return istoric.map((i) => ({
      ...i,
      anvelopaSerie: i.anvelopa?.serieAnvelopa || '-',
      anvelopaMarca: i.anvelopa?.marca || '-',
      anvelopaDimensiune: i.anvelopa?.dimensiune || '-',
      vehiculNumarIntern: i.vehicul?.numarIntern || '-',
      vehiculInmatriculare: i.vehicul?.numarInmatriculare || '-',
      tipMasurare: i.vehicul?.tipMasurare || 'KM',
    }));
  }

  async getComparatieMarcireTCO() {
    const [anvelope, efacturaTireItems] = await Promise.all([
      this.prisma.anvelopa.findMany({
        select: {
          marca: true,
          dimensiune: true,
          pretAchizitie: true,
          costResapareTotal: true,
          rulajTotalKm: true,
        },
      }),
      this.prisma.eFacturaItem.findMany({
        where: {
          stare: { not: 'ELIMINAT' },
          pretUnitar: { gt: 100 },
          OR: [
            { descrierePiesa: { contains: 'R22.5', mode: 'insensitive' } },
            { descrierePiesa: { contains: 'R22', mode: 'insensitive' } },
            { descrierePiesa: { contains: 'R25', mode: 'insensitive' } },
            { descrierePiesa: { contains: '315/80', mode: 'insensitive' } },
            { descrierePiesa: { contains: '385/65', mode: 'insensitive' } },
            { descrierePiesa: { contains: 'anvelop', mode: 'insensitive' } },
          ],
        },
        select: {
          descrierePiesa: true,
          pretUnitar: true,
          cantitate: true,
          observatiiIntern: true,
          factura: {
            select: {
              numarFactura: true,
              dataFactura: true,
              numeVanzator: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
      }),
    ]);

    const marcile = new Map<string, { count: number; costTotal: number; rulajTotal: number }>();

    anvelope.forEach((a) => {
      const marca = (a.marca || 'NESPECIFICAT').trim().toUpperCase();
      if (!marcile.has(marca)) {
        marcile.set(marca, { count: 0, costTotal: 0, rulajTotal: 0 });
      }
      const data = marcile.get(marca)!;
      data.count += 1;
      data.costTotal += (a.pretAchizitie || 0) + (a.costResapareTotal || 0);
      data.rulajTotal += Math.max(100, a.rulajTotalKm || 0);
    });

    // Build e-Factura reference net unit price per brand (and per brand+dimension)
    const validEfItems = efacturaTireItems.filter((it) => {
      const obs = String(it.observatiiIntern || '');
      if (obs.startsWith('Repartizat pe ') || obs.startsWith('Reducere aplicată pe ')) return false;
      const desc = String(it.descrierePiesa || '').toUpperCase();
      if (/\b(MONTAJ|DEMONTAJ|ECHILIBR|REPARAT|PETIC|VALVA|TAXA\s+ECO)\b/.test(desc)) return false;
      return Number(it.pretUnitar || 0) > 100 && Number(it.cantitate || 0) > 0;
    });

    const extractDimNorm = (text: string): string | null => {
      const m = text.toUpperCase().match(/\b(\d{3}\/\d{2}\s*R\s*\d{2}(?:\.5)?|\d{2}\.\d\s*R\s*\d{2})\b/);
      if (!m) return null;
      return m[1]
        .replace(/\s+/g, '')
        .replace(/R22(?!\.5)/, 'R22.5')
        .replace(/R(\d)/, ' R$1');
    };

    const brandNames = Array.from(marcile.keys()).sort((a, b) => b.length - a.length);
    const efRefByBrand = new Map<
      string,
      {
        priceSum: number;
        qtySum: number;
        latestPrice: number;
        latestDate: string | null;
        latestSupplier: string | null;
        latestInvoice: string | null;
        byDim: Record<string, { priceSum: number; qtySum: number }>;
      }
    >();

    for (const it of validEfItems) {
      const descUpper = String(it.descrierePiesa || '').toUpperCase();
      // Match all fleet brands whose exact name or primary brand word appears in the e-Factura tire description
      const exactMatches = brandNames.filter((brand) => brand.length >= 3 && descUpper.includes(brand));
      const matchedBrands =
        exactMatches.length > 0
          ? exactMatches
          : brandNames.filter((brand) => {
              const token = brand.split(' ')[0];
              return token.length >= 4 && descUpper.includes(token);
            });
      if (matchedBrands.length === 0) continue;

      const price = Number(it.pretUnitar);
      const qty = Math.max(1, Number(it.cantitate || 1));
      const dim = extractDimNorm(descUpper);
      const invDate = it.factura?.dataFactura ? it.factura.dataFactura.toISOString().slice(0, 10) : null;

      for (const matchedBrand of matchedBrands) {
        let entry = efRefByBrand.get(matchedBrand);
        if (!entry) {
          entry = {
            priceSum: 0,
            qtySum: 0,
            latestPrice: price,
            latestDate: invDate,
            latestSupplier: it.factura?.numeVanzator || null,
            latestInvoice: it.factura?.numarFactura || null,
            byDim: {},
          };
          efRefByBrand.set(matchedBrand, entry);
        }
        entry.priceSum += price * qty;
        entry.qtySum += qty;
        if (dim) {
          if (!entry.byDim[dim]) entry.byDim[dim] = { priceSum: 0, qtySum: 0 };
          entry.byDim[dim].priceSum += price * qty;
          entry.byDim[dim].qtySum += qty;
        }
      }
    }

    const rezultat = Array.from(marcile.entries()).map(([marca, data]) => {
      const tcoPer1000Km = data.costTotal / (data.rulajTotal / 1000);
      const efRef = efRefByBrand.get(marca);
      const dimPrices: Record<string, number> = {};
      if (efRef) {
        for (const [dk, dv] of Object.entries(efRef.byDim)) {
          dimPrices[dk] = Number((dv.priceSum / dv.qtySum).toFixed(2));
        }
      }
      return {
        marca,
        numarAnvelope: data.count,
        costMediuAchizitie: Number((data.costTotal / data.count).toFixed(2)),
        rulajMediuKm: Number((data.rulajTotal / data.count).toFixed(0)),
        tcoPer1000Km: Number(tcoPer1000Km.toFixed(2)),
        pretReferintaEFactura: efRef ? Number((efRef.priceSum / efRef.qtySum).toFixed(2)) : null,
        pretReferintaEFacturaData: efRef?.latestDate || null,
        pretReferintaEFacturaFurnizor: efRef?.latestSupplier || null,
        pretReferintaEFacturaFactura: efRef?.latestInvoice || null,
        pretReferintaEFacturaDimensiuni: dimPrices,
      };
    });

    return rezultat;
  }

  async getDepozitStoc() {
    return this.prisma.anvelopa.findMany({
      where: { stare: 'IN_STOC' },
      include: { depozit: true, _count: { select: { istoricPermutari: true } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async updateAnvelopa(id: string, data: any) {
    const nextStare = data.stare !== undefined ? data.stare : undefined;
    const clearDepozit = nextStare === 'MONTATA' || nextStare === 'CASATA' || nextStare === 'RESAPATA';
    const clearMountRefs = nextStare === 'IN_STOC' || nextStare === 'CASATA' || nextStare === 'RESAPATA';

    return this.prisma.anvelopa.update({
      where: { id },
      data: {
        serieAnvelopa: data.serieAnvelopa !== undefined ? data.serieAnvelopa : undefined,
        codDot: data.codDot !== undefined ? data.codDot : undefined,
        marca: data.marca !== undefined ? data.marca : undefined,
        model: data.model !== undefined ? data.model : undefined,
        dimensiune: data.dimensiune !== undefined ? data.dimensiune : undefined,
        adancimeInitialaMm: data.adancimeInitialaMm !== undefined ? Number(data.adancimeInitialaMm) : undefined,
        adancimeCurentaMm: data.adancimeCurentaMm !== undefined ? Number(data.adancimeCurentaMm) : undefined,
        pretAchizitie: data.pretAchizitie !== undefined ? Number(Number(data.pretAchizitie).toFixed(2)) : undefined,
        furnizor: data.furnizor !== undefined ? (data.furnizor ? String(data.furnizor).trim() : null) : undefined,
        numarFactura: data.numarFactura !== undefined ? (data.numarFactura ? String(data.numarFactura).trim() : null) : undefined,
        dataFactura: data.dataFactura !== undefined ? (data.dataFactura ? new Date(data.dataFactura) : null) : undefined,
        depozitId: clearDepozit ? null : (data.depozitId !== undefined ? data.depozitId : undefined),
        ...(clearMountRefs
          ? {
              vehiculId: null,
              pozitieAxId: null,
              kilometrajMontare: null,
              oreMontare: null,
            }
          : {}),
        stare: nextStare,
      },
      include: { depozit: true },
    });
  }

  async deleteAnvelopa(id: string) {
    return this.prisma.anvelopa.delete({
      where: { id },
    });
  }

  async reclasificaInArticolStoc(
    id: string,
    data: {
      categorie: string;
      subcategorie?: string;
      denumire?: string;
      depozitId?: string;
      unitateMasura?: string;
    },
  ) {
    const cleanCategorie = String(data.categorie || '').trim();
    if (!cleanCategorie) {
      throw new BadRequestException('Categoria este obligatorie pentru mutarea în gestiunea de piese.');
    }
    if (isTireItem({ categorie: cleanCategorie })) {
      throw new BadRequestException('Alegeți o categorie de piese/materiale atelier (nu Anvelope) pentru reclasificare.');
    }
    const cleanSubcategorie = String(data.subcategorie || '').trim() || null;

    return this.prisma.$transaction(async (tx) => {
      const anvelopa = await tx.anvelopa.findUnique({
        where: { id },
        include: { depozit: true },
      });
      if (!anvelopa) throw new NotFoundException('Articolul nu a fost găsit.');
      if (anvelopa.stare === 'MONTATA' || anvelopa.vehiculId || anvelopa.pozitieAxId) {
        throw new BadRequestException(
          'Articolul este montat pe un vehicul. Demontați-l mai întâi înainte de reclasificare.',
        );
      }

      // 1. Asigurăm existența categoriei și subcategoriei în DB
      let cat = await tx.categorieStoc.findFirst({
        where: { nume: { equals: cleanCategorie, mode: 'insensitive' } },
      });
      if (!cat) {
        const isFluid = /lubrifian|ulei|fluid|antigel|adblue|racire|lichid|vaselin/i.test(cleanCategorie);
        cat = await tx.categorieStoc.create({
          data: {
            nume: cleanCategorie,
            stocMinimImplicit: isFluid ? 20 : 5,
            esteFluid: isFluid,
          },
        });
      }
      const canonicalCatName = cat.nume;
      let canonicalSubName = cleanSubcategorie;
      if (cleanSubcategorie) {
        let sub = await tx.subcategorieStoc.findFirst({
          where: {
            categorieStocId: cat.id,
            nume: { equals: cleanSubcategorie, mode: 'insensitive' },
          },
        });
        if (!sub) {
          sub = await tx.subcategorieStoc.create({
            data: { categorieStocId: cat.id, nume: cleanSubcategorie },
          });
        }
        canonicalSubName = sub.nume;
      }

      // 2. Rezolvăm depozitul țintă
      let targetDepozitId = data.depozitId || anvelopa.depozitId || null;
      if (!targetDepozitId) {
        const firstDep = await tx.depozit.findFirst();
        targetDepozitId = firstDep?.id || null;
      }

      const rawNameFromTire = [anvelopa.marca, anvelopa.model]
        .filter((v) => v && !/generic|nespecificat/i.test(String(v)))
        .join(' ')
        .trim();
      const finalDenumire = String(data.denumire || '').trim() || rawNameFromTire || anvelopa.model || anvelopa.serieAnvelopa;
      const pretAchizitie = Number(anvelopa.pretAchizitie || 0);
      const lotFurnizor = anvelopa.furnizor?.trim() || 'Reclasificat din Magazie Anvelope';
      const lotNumarFactura = anvelopa.numarFactura?.trim() || 'RECLASIFICARE';
      const lotDataFactura = anvelopa.dataFactura || new Date();

      // 3. Căutăm inteligent un ArticolStoc existent în depozit (evităm duplicatele)
      const searchClauses: any[] = [
        { codArticol: { equals: anvelopa.serieAnvelopa, mode: 'insensitive' } },
        { denumire: { equals: finalDenumire, mode: 'insensitive' } },
      ];
      if (anvelopa.model && anvelopa.model.trim() && anvelopa.model.trim().toLowerCase() !== finalDenumire.toLowerCase()) {
        searchClauses.push({ denumire: { equals: anvelopa.model.trim(), mode: 'insensitive' } });
      }

      let articol = await tx.articolStoc.findFirst({
        where: {
          depozitId: targetDepozitId,
          OR: searchClauses,
        },
        include: {
          intrariStoc: {
            orderBy: { dataFactura: 'desc' },
          },
        },
      });

      if (articol) {
        const wasLegacyTireDuplicate = isTireItem({
          categorie: articol.categorie,
          subcategorie: articol.subcategorie,
        });
        const nextStoc = wasLegacyTireDuplicate
          ? (articol.stocCurent > 0 ? articol.stocCurent : 1)
          : Number((Number(articol.stocCurent || 0) + 1).toFixed(4));

        articol = await tx.articolStoc.update({
          where: { id: articol.id },
          data: {
            denumire: finalDenumire,
            categorie: canonicalCatName,
            subcategorie: canonicalSubName,
            stocCurent: nextStoc,
            pretUnitar: pretAchizitie > 0 ? pretAchizitie : articol.pretUnitar,
          },
          include: {
            intrariStoc: {
              orderBy: { dataFactura: 'desc' },
            },
          },
        });

        // Reconciliem loturile FIFO astfel încât SUM(cantitateRamasa) să corespundă exact cu nextStoc
        const sumRamasa = Number(
          (articol.intrariStoc || [])
            .filter((lot) => Number(lot.cantitateIntrata || 0) > 0)
            .reduce(
              (sum, lot) =>
                sum +
                (lot.cantitateRamasa !== null && lot.cantitateRamasa !== undefined
                  ? Number(lot.cantitateRamasa)
                  : Number(lot.cantitateIntrata || 0)),
              0,
            )
            .toFixed(4),
        );
        const lotDelta = Number((nextStoc - sumRamasa).toFixed(4));
        if (lotDelta > 0.0001) {
          await tx.intrareStoc.create({
            data: {
              articolStocId: articol.id,
              depozitId: targetDepozitId,
              furnizor: lotFurnizor,
              numarFactura: lotNumarFactura,
              dataFactura: lotDataFactura,
              cantitateIntrata: lotDelta,
              cantitateRamasa: lotDelta,
              pretUnitar: pretAchizitie,
              pretTotal: Number((lotDelta * pretAchizitie).toFixed(2)),
              observatii: `Reclasificat din Magazie Anvelope (${anvelopa.marca} ${anvelopa.model}) în categoria ${canonicalCatName}`,
            },
          });
        }
      } else {
        articol = await tx.articolStoc.create({
          data: {
            codArticol: anvelopa.serieAnvelopa,
            denumire: finalDenumire,
            categorie: canonicalCatName,
            subcategorie: canonicalSubName,
            stocCurent: 1,
            stocMinim: cat.stocMinimImplicit ?? 5,
            pretUnitar: pretAchizitie,
            unitateMasura: data.unitateMasura || 'buc',
            depozitId: targetDepozitId,
          },
          include: {
            intrariStoc: {
              orderBy: { dataFactura: 'desc' },
            },
          },
        });

        await tx.intrareStoc.create({
          data: {
            articolStocId: articol.id,
            depozitId: targetDepozitId,
            furnizor: lotFurnizor,
            numarFactura: lotNumarFactura,
            dataFactura: lotDataFactura,
            cantitateIntrata: 1,
            cantitateRamasa: 1,
            pretUnitar: pretAchizitie,
            pretTotal: pretAchizitie,
            observatii: `Mutat automat din Magazie Anvelope (${anvelopa.marca} ${anvelopa.model}) în categoria ${canonicalCatName}`,
          },
        });
      }

      // 4. Eliminăm înregistrarea greșită din tabela Anvelopa
      await tx.anvelopa.delete({ where: { id: anvelopa.id } });

      return {
        mesaj: `Articolul „${finalDenumire}” a fost mutat din Magazie Anvelope în ${canonicalCatName}${canonicalSubName ? ` › ${canonicalSubName}` : ''}.`,
        articol,
      };
    });
  }

  async adaugaAnvelopeSerializateStoc(data: {
    cantitate?: number;
    marca: string;
    model: string;
    dimensiune: string;
    adancimeMm?: number;
    codDot?: string;
    pretAchizitie: number;
    depozitId: string;
    serii?: string[];
    furnizor?: string;
    numarFactura?: string;
    dataFactura?: string;
  }) {
    const depozitId = data.depozitId;
    const pret = Number(Number(data.pretAchizitie || 0).toFixed(2));
    const created = [];
    const count = data.serii && data.serii.length > 0 ? data.serii.length : (data.cantitate || 1);

    for (let i = 0; i < count; i++) {
      const serie = data.serii && data.serii[i]
        ? data.serii[i]
        : `SN-${Date.now().toString().slice(-6)}-${i + 1}`;
      const item = await this.prisma.anvelopa.create({
        data: {
          serieAnvelopa: serie,
          codDot: data.codDot || 'DOT-2026',
          marca: data.marca,
          model: data.model,
          dimensiune: data.dimensiune,
          adancimeInitialaMm: 0,
          adancimeCurentaMm: 0,
          pretAchizitie: pret,
          furnizor: data.furnizor?.trim() || null,
          numarFactura: data.numarFactura?.trim() || null,
          dataFactura: data.dataFactura ? new Date(data.dataFactura) : null,
          stare: 'IN_STOC',
          depozitId,
        },
      });
      created.push(item);
    }
    return created;
  }
}
