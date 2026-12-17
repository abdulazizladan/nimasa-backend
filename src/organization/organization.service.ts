import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, UpdateResult } from 'typeorm';
import { Organization } from './entities/organization.entity';
import { Department } from './entities/department.entity';
import { CreateOrganizationDto } from './DTO/create-organization.dto';
import { CreateDepartmentDto } from './DTO/create-department.dto';
import { UpdateOrganizationDto } from './DTO/update-organization.dto';
import { UpdateDepartmentDto } from './DTO/update-department.dto';
import { StrategicDeliverable } from '../deliverables/entities/strategic-deliverable.entity';
import { PriorityArea } from './entities/priority-area.entity';

@Injectable()
export class OrganizationService {
  constructor(
    @InjectRepository(Department)
    private readonly departmentRepository: Repository<Department>,
    @InjectRepository(Organization) // Inject Organization Repository to check FK constraint
    private readonly organizationRepository: Repository<Organization>,
    @InjectRepository(PriorityArea)
    private readonly priorityAreaRepository: Repository<PriorityArea>
  ) {}


  // --- Helper to validate Organization FK ---
  private async findOrganization(code: string): Promise<Organization> {
    const organization = await this.organizationRepository.findOne({
      where: { code },
    });

    if (!organization) {
      throw new NotFoundException(`Organization with code "${code}" not found. Cannot link department.`);
    }
    return organization;
  }

  /** Department codes are unique; says so plainly instead of failing with a database error. */
  private async assertCodeIsFree(code: string, exceptId?: string): Promise<void> {
    const existing = await this.departmentRepository.findOne({ where: { code } });
    if (existing && existing.id !== exceptId) {
      throw new BadRequestException(`Department code "${code}" is already used by ${existing.name}.`);
    }
  }

  /**
   * Creates a new department and links it to an existing organization.
   * @param createDepartmentDto Data to create the department.
   * @returns The newly created department entity.
   */
  async createDepartment(createDepartmentDto: CreateDepartmentDto): Promise<Department> {
    const { organizationCode, ...departmentData } = createDepartmentDto;

    // 1. Validate that the parent organization exists
    const organization = await this.findOrganization(organizationCode);
    await this.assertCodeIsFree(departmentData.code);

    // 2. Create the department entity and attach the organization object
    const newDepartment = this.departmentRepository.create({
      ...departmentData,
      organization: organization,
    });
    
    // 3. Save to database
    return this.departmentRepository.save(newDepartment);
  }

  
  /**
   * Retrieves all organizations, optionally loading their departments.
   * @param includeDepartments Flag to load related departments.
   * @returns An array of organization entities.
   */
  async findAll(includeDepartments: boolean = false): Promise<Organization[]> {
    return this.organizationRepository.find({
      relations: includeDepartments ? ['departments'] : [],
      order: { name: 'ASC' },
    });
  }

  /**
   * Retrieves a single organization by its unique code.
   * @param code The unique code of the organization.
   * @returns The organization entity.
   * @throws NotFoundException if the organization does not exist.
   */
  async findOne(code: string): Promise<Organization> {
    const organization = await this.organizationRepository.findOne({
      where: { code },
      relations: [
        'departments',
        'priorityAreas',
        'priorityAreas.deliverables',
        'priorityAreas.deliverables.outputIndicators'
      ], // Always load departments for single view
    });

    if (!organization) {
      throw new NotFoundException(`Organization with code "${code}" not found.`);
    }
    return organization;
  }

  /**
   * Updates an existing organization by its unique code.
   * @param code The unique code of the organization to update.
   * @param updateOrganizationDto Data to update the organization.
   * @returns The fully updated organization entity.
   * @throws NotFoundException if the organization does not exist.
   */
  async update(code: string, updateOrganizationDto: UpdateOrganizationDto): Promise<Organization> {
    // 1. Attempt the update directly. We use the code in the WHERE clause.
    const updateResult: UpdateResult = await this.organizationRepository.update(
      { code },
      updateOrganizationDto,
    );

    // 2. Check the result: If no row was affected, the organization was not found.
    if (updateResult.affected === 0) {
      throw new NotFoundException(`Organization with code "${code}" not found.`);
    }

    // 3. Fetch and return the fully updated entity with relations.
    return this.findOne(code);
  }


  /**
   * Removes an organization by its unique code.
   * @param code The unique code of the organization to remove.
   * @throws NotFoundException if the organization does not exist.
   */
  async remove(code: string): Promise<void> {
    // Using delete for simplicity, which returns a DeleteResult
    const result = await this.organizationRepository.delete({ code });

    if (result.affected === 0) {
      throw new NotFoundException(`Organization with code "${code}" not found.`);
    }
    // We don't need to return anything on successful deletion (void).
  }

  /**
   * Find all departments
   * @returns List of all departments
   */
  async findAllDepartments(): Promise<Department[]> {
    return this.departmentRepository.find({
      relations: ['organization'],
    });
  }

  /**
   * Find a single department by its ID.
   * @param id The UUID of the department.
   * @returns The found department.
   * @throws NotFoundException if the department is not found.
   */
  async findOneDepartment(id: string): Promise<Department> {
    const department = await this.departmentRepository.findOne({
      where: { id },
      relations: ['organization'],
    });

    if (!department) {
      throw new NotFoundException(`Department with ID "${id}" not found.`);
    }
    return department;
  }

  /**
   * Updates a department. Optional fields sent as null are cleared; fields left out are unchanged.
   * Deliverables store their responsible department by name, so a rename is applied to them too.
   */
  async updateDepartment(id: string, updateDepartmentDto: UpdateDepartmentDto): Promise<Department> {
    const { organizationCode, ...departmentData } = updateDepartmentDto;
    const current = await this.findOneDepartment(id);
    const organization = organizationCode ? await this.findOrganization(organizationCode) : null;
    if (departmentData.code) await this.assertCodeIsFree(departmentData.code, id);

    await this.departmentRepository.manager.transaction(async (manager) => {
      await manager.update(Department, { id }, { ...departmentData, ...(organization && { organization }) });

      const newName = departmentData.name;
      if (newName && newName !== current.name) {
        await manager
          .createQueryBuilder()
          .update(StrategicDeliverable)
          .set({ responsibleDepartment: newName })
          .where('LOWER(TRIM(responsibleDepartment)) = LOWER(TRIM(:oldName))', { oldName: current.name })
          .execute();
      }
    });

    return this.findOneDepartment(id);
  }

  /** Deletes a department (its monthly performance records go with it). Deliverables keep its name. */
  async removeDepartment(id: string): Promise<void> {
    const result = await this.departmentRepository.delete({ id });
    if (result.affected === 0) {
      throw new NotFoundException(`Department with ID "${id}" not found.`);
    }
  }

    /**
   * Retrieves all priority areas.
   * @returns An array of PriorityArea entities.
   */
  async findAllPriorityAreas(): Promise<PriorityArea[]> {
    // Use the injected PriorityArea repository to find all priority areas.
    return this.priorityAreaRepository.find({
      relations: ['deliverables']
      // Optional: Add sorting or relations if needed, e.g., order: { name: 'ASC' }
    });
  }
}
