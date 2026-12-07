import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Difficulty } from '../../core';
import { TenantScoped } from '../../common/tenant-scoped';

@Entity()
export class QuestionPool extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({ type: 'json', nullable: true })
  tags?: string[];

  /** Question ids. */
  @Column({ type: 'json', nullable: true })
  pool: number[];

  @Column({ nullable: true })
  version?: string;

  @Column({ type: 'varchar', nullable: true })
  difficulty?: Difficulty;

  @Column({ nullable: true })
  category?: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
