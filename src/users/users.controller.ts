import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { UsersService } from "./users.service";
import { CreateUserDto, UpdateUserDto } from "./dto/user.dto";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";

/**
 * Gestion de usuarios del servidor de contenidos (solo admin)
 * y reportes de contenido subido (solo admin).
 */
@Controller()
@UseGuards(RolesGuard)
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get("users")
  @Roles("admin")
  list() {
    return this.users.list();
  }

  @Post("users")
  @Roles("admin")
  create(@Body() dto: CreateUserDto) {
    return this.users.create(dto);
  }

  @Patch("users/:id")
  @Roles("admin")
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.users.update(id, dto);
  }

  @Delete("users/:id")
  @Roles("admin")
  @HttpCode(204)
  async remove(@Param("id", ParseUUIDPipe) id: string) {
    await this.users.remove(id);
  }

  /** Reporte de contenido: totales, por tipo, por creador y almacenamiento. */
  @Get("reports/content")
  @Roles("admin")
  report() {
    return this.users.report();
  }
}
