import { Module } from "@nestjs/common";
import { TransferController } from "./transfer.controller";
import { TransferService } from "./transfer.service";
import { StudyPlansTransferController } from "./study-plans-transfer.controller";
import { StudyPlansTransferService } from "./study-plans-transfer.service";

/**
 * Recepcion de cursos y planes de estudio transferidos desde la plataforma.
 */
@Module({
  controllers: [TransferController, StudyPlansTransferController],
  providers: [TransferService, StudyPlansTransferService],
  exports: [TransferService, StudyPlansTransferService],
})
export class TransferModule {}
