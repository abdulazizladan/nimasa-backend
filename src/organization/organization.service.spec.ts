import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { OrganizationService } from './organization.service';
import { OrganizationStartupService } from './organization-startup.service';
import { Organization } from './entities/organization.entity';
import { Department } from './entities/department.entity';
import { PriorityArea } from './entities/priority-area.entity';
import { DepartmentMonthlyPerformance } from '../performance/entities/department-performance.entity';
import { StrategicDeliverable } from '../deliverables/entities/strategic-deliverable.entity';

describe('OrganizationService departments', () => {
  let db: DataSource;
  let service: OrganizationService;
  let dept: Department;

  beforeEach(async () => {
    db = await new DataSource({
      type: 'sqlite', database: ':memory:', synchronize: true, entities: [__dirname + '/../**/entities/*.entity.ts'],
    }).initialize();
    service = new OrganizationService(db.getRepository(Department), db.getRepository(Organization), db.getRepository(PriorityArea));
    await db.getRepository(Organization).save({ code: 'NIMASA', name: 'Agency' });
    dept = await service.createDepartment({
      code: 'FIN', name: 'Finance', head: 'Jane Doe', organizationCode: 'NIMASA',
      description: 'Money', directorEmail: 'jane@example.com', contactPhone: '+23400000000',
    });
  });

  afterEach(() => db.destroy());

  it('clears optional fields sent as null and leaves omitted ones alone', async () => {
    const updated = await service.updateDepartment(dept.id, { description: null, contactPhone: null } as any);
    expect(updated.description).toBeNull();
    expect(updated.contactPhone).toBeNull();
    expect(updated.directorEmail).toBe('jane@example.com');
  });

  it('carries a rename over to the deliverables assigned to the department', async () => {
    const repo = db.getRepository(StrategicDeliverable);
    const base = { serialNumber: 1, ministry: '', priorityArea: '', outcome: '', deliverable: '', baselineType: '', indicator: '', supportingEvidence: '' };
    const mine = await repo.save({ ...base, responsibleDepartment: 'finance ' });
    const other = await repo.save({ ...base, serialNumber: 2, responsibleDepartment: 'Operations' });
    await service.updateDepartment(dept.id, { name: 'Finance and Accounts' });
    expect((await repo.findOneByOrFail({ id: mine.id })).responsibleDepartment).toBe('Finance and Accounts');
    expect((await repo.findOneByOrFail({ id: other.id })).responsibleDepartment).toBe('Operations');
  });

  it('rejects a code another department uses', async () => {
    const other = await service.createDepartment({ code: 'OPS', name: 'Operations', head: 'John Doe', organizationCode: 'NIMASA' });
    await expect(service.updateDepartment(other.id, { code: 'FIN' })).rejects.toThrow(BadRequestException);
    await expect(service.updateDepartment(dept.id, { code: 'FIN' })).resolves.toBeDefined();
  });

  it('deletes a department, and reports one that does not exist', async () => {
    await service.removeDepartment(dept.id);
    expect(await service.findAllDepartments()).toHaveLength(0);
    await expect(service.removeDepartment(dept.id)).rejects.toThrow(NotFoundException);
  });

  it('gives departments with invalid ids a valid one, keeping their performance records', async () => {
    await db.query(`INSERT INTO "Department" ("id", "code", "name", "head", "organizationCode") VALUES ('', 'F&A', 'Admin', 'A', 'NIMASA'), ('biuh', 'HCD', 'People', 'B', 'NIMASA')`);
    await db.query(`INSERT INTO "DepartmentMonthlyPerformance" ("id", "year", "month", "departmentId") VALUES ('p1', 2025, 1, 'biuh')`);
    const startup = new OrganizationStartupService(db);
    expect(await startup.repairDepartmentIds()).toBe(2);
    expect(await startup.repairDepartmentIds()).toBe(0);
    const record = await db.getRepository(DepartmentMonthlyPerformance).findOneOrFail({ where: { id: 'p1' }, relations: ['department'] });
    expect(record.department.code).toBe('HCD');
    expect((await service.findOneDepartment(dept.id)).code).toBe('FIN');
  });
});
