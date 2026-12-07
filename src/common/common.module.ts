import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwksController, KeysService, SigningKeysController } from './keys.service';
import { SigningKey } from './signing-key.entity';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([SigningKey])],
  controllers: [JwksController, SigningKeysController],
  providers: [KeysService],
  exports: [KeysService],
})
export class CommonModule {}
