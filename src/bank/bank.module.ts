import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QuestionStatusChange } from './question-status-change.entity';

@Module({ imports: [TypeOrmModule.forFeature([QuestionStatusChange])] })
export class BankModule {}
