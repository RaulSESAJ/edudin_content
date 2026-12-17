import { BadRequestException, Inject, Injectable, Logger } from "@nestjs/common";
import { asc, eq } from "drizzle-orm";
import { DB, type DrizzleDb } from "../db/db.module";
import {
  transferredStudyPlanItems,
  transferredStudyPlans,
} from "../db/schema";

export interface IncomingPlanItem {
  grade: number;
  subjectName: string;
  sortOrder?: number;
}

export interface IncomingStudyPlan {
  sourcePlanId: string;
  name: string;
  kind?: string;
  level: string;
  isOfficial?: boolean;
  items: IncomingPlanItem[];
}

/**
 * Upsert de planes de estudio transferidos desde edudin-platform (D49).
 *
 * Idempotente por `sourcePlanId`: reenviar el mismo plan incrementa la
 * version y reemplaza los items dentro de una transaccion.
 */
@Injectable()
export class StudyPlansTransferService {
  private readonly logger = new Logger(StudyPlansTransferService.name);

  constructor(@Inject(DB) private readonly db: DrizzleDb) {}

  async upsert(dto: IncomingStudyPlan) {
    if (!dto.items?.length) {
      throw new BadRequestException("El plan no tiene items");
    }

    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select({
          id: transferredStudyPlans.id,
          version: transferredStudyPlans.version,
        })
        .from(transferredStudyPlans)
        .where(eq(transferredStudyPlans.sourcePlanId, dto.sourcePlanId))
        .limit(1)
        .then((r) => r[0]);

      const nextVersion = existing ? existing.version + 1 : 1;
      let planId: string;

      if (existing) {
        planId = existing.id;
        await tx
          .update(transferredStudyPlans)
          .set({
            name: dto.name,
            kind: dto.kind ?? "official",
            level: dto.level,
            isOfficial: dto.isOfficial ?? true,
            version: nextVersion,
            transferredAt: new Date(),
          })
          .where(eq(transferredStudyPlans.id, planId));

        await tx
          .delete(transferredStudyPlanItems)
          .where(eq(transferredStudyPlanItems.planId, planId));
      } else {
        const [created] = await tx
          .insert(transferredStudyPlans)
          .values({
            sourcePlanId: dto.sourcePlanId,
            name: dto.name,
            kind: dto.kind ?? "official",
            level: dto.level,
            isOfficial: dto.isOfficial ?? true,
            version: 1,
          })
          .returning({ id: transferredStudyPlans.id });
        planId = created.id;
      }

      const sorted = [...dto.items].sort(
        (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
      );

      for (const item of sorted) {
        await tx.insert(transferredStudyPlanItems).values({
          planId,
          grade: item.grade,
          subjectName: item.subjectName,
          sortOrder: item.sortOrder ?? 0,
        });
      }

      this.logger.log(
        `Plan transferido ${dto.sourcePlanId} v${nextVersion} (${sorted.length} items)`,
      );

      return {
        ok: true,
        planId,
        sourcePlanId: dto.sourcePlanId,
        version: nextVersion,
        items: sorted.length,
      };
    });
  }

  /** Inventario de planes (depuracion). */
  async list() {
    const plans = await this.db
      .select()
      .from(transferredStudyPlans)
      .orderBy(asc(transferredStudyPlans.level), asc(transferredStudyPlans.name));

    const items = await this.db
      .select()
      .from(transferredStudyPlanItems)
      .orderBy(
        asc(transferredStudyPlanItems.grade),
        asc(transferredStudyPlanItems.sortOrder),
      );

    const byPlan = new Map<string, typeof items>();
    for (const it of items) {
      const list = byPlan.get(it.planId) ?? [];
      list.push(it);
      byPlan.set(it.planId, list);
    }

    return plans.map((p) => ({
      ...p,
      items: byPlan.get(p.id) ?? [],
    }));
  }
}
