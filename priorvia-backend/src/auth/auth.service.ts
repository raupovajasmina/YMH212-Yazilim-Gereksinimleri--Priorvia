import {
  Injectable,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto, LoginDto } from './dto/auth.dto';
import {
  publicUserSelect,
  type PublicUser,
} from '../common/public-user.select';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existing) throw new ConflictException('Bu e-posta zaten kayitli.');

    const hashed = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: { name: dto.name, email: dto.email, password: hashed },
      select: publicUserSelect,
    });

    return this.authResponse(user);
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { ...publicUserSelect, password: true },
    });
    if (!user) throw new UnauthorizedException('Gecersiz kimlik bilgileri.');

    const match = await bcrypt.compare(dto.password, user.password);
    if (!match) throw new UnauthorizedException('Gecersiz kimlik bilgileri.');

    return this.authResponse({
      id: user.id,
      name: user.name,
      email: user.email,
    });
  }

  private authResponse(user: PublicUser) {
    return {
      user,
      token: this.jwt.sign({ sub: user.id, email: user.email }),
    };
  }
}
