import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { Department } from './entities/department.entity';

/**
 * Data upkeep run when the API starts: departments entered by hand with a blank or non-UUID id
 * can't be reached by /departments/:id, so they can't be edited or deleted. Each gets a proper id.
 * Does nothing once every id is valid.
 */
@Injectable()
export class OrganizationStartupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(OrganizationStartupService.name);

  constructor(private readonly dataSource: DataSource) {}

  async onApplicationBootstrap(): Promise<void> {
    // A failure is logged but doesn't stop the API from starting; the next start retries
    try {
      const repaired = await this.repairDepartmentIds();
      if (repaired > 0) this.logger.log(`Gave ${repaired} department(s) a valid id.`);
    } catch (err) {
      this.logger.error('Department id repair failed', err as Error);
    }
  }

  async repairDepartmentIds(): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      const broken = (await manager.find(Department)).filter((d) => !isUUID(d.id));
      if (broken.length === 0) return 0;

      // Let the department and its performance records change id together (SQLite checks at commit)
      if (this.dataSource.options.type === 'sqlite') await manager.query('PRAGMA defer_foreign_keys = ON');
      for (const { id, code } of broken) {
        const newId = randomUUID();
        await manager.query('UPDATE "DepartmentMonthlyPerformance" SET "departmentId" = ? WHERE "departmentId" = ?', [newId, id]);
        await manager.query('UPDATE "Department" SET "id" = ? WHERE "code" = ?', [newId, code]);
      }
      return broken.length;
    });
  }
}
