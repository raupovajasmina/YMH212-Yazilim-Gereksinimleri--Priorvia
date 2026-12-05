import { NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayInit,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { getFrontendUrl } from '../config/cors.config';
import { PrismaService } from '../prisma/prisma.service';
import { MembershipService } from '../membership/membership.service';
import { publicUserSelect } from '../common/public-user.select';
import type { AuthUser } from '../auth/auth-user';

/** Bağlantı doğrulandıktan sonra socket.data'da tutulan bilgiler. */
interface SocketData {
  user: AuthUser;
}

export const WS_UNAUTHORIZED_MESSAGE =
  'Yetkisiz: gecersiz veya eksik token (handshake.auth.token).';

/**
 * Gerçek zamanlı görev olayları.
 * - Bağlanırken handshake.auth.token ile JWT doğrulanır; geçersizse bağlantı
 *   reddedilir (istemci 'connect_error' alır).
 * - 'join:project' yalnızca projenin ekibine üye olan kullanıcıyı odaya alır;
 *   aksi hâlde istemciye 'join:error' olayı gönderilir.
 */
@WebSocketGateway({ cors: { origin: getFrontendUrl() } })
export class EventsGateway implements OnGatewayInit {
  @WebSocketServer()
  server: Server;

  constructor(
    private jwt: JwtService,
    private prisma: PrismaService,
    private membership: MembershipService,
  ) {}

  afterInit(server: Server) {
    server.use((socket, next) => {
      this.authenticate(socket)
        .then(() => next())
        .catch(() => next(new Error(WS_UNAUTHORIZED_MESSAGE)));
    });
  }

  @SubscribeMessage('join:project')
  async handleJoinProject(
    @MessageBody() projectId: unknown,
    @ConnectedSocket() client: Socket,
  ) {
    const { user } = client.data as SocketData;
    if (
      typeof projectId !== 'string' ||
      !(await this.canAccessProject(user.id, projectId))
    ) {
      client.emit('join:error', {
        projectId,
        message: 'Bu projeye erisim yetkiniz yok.',
      });
      return;
    }

    await client.join(`project:${projectId}`);
    client.emit('joined', { projectId });
  }

  emitToProject(projectId: string, event: string, data: unknown) {
    this.server.to(`project:${projectId}`).emit(event, data);
  }

  private async authenticate(socket: Socket): Promise<void> {
    const auth = socket.handshake.auth as { token?: unknown };
    if (typeof auth.token !== 'string' || auth.token === '') {
      throw new Error('Token yok.');
    }
    const payload = await this.jwt.verifyAsync<{ sub: string }>(auth.token);
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: publicUserSelect,
    });
    if (!user) throw new Error('Kullanici bulunamadi.');
    (socket.data as SocketData).user = user;
  }

  private async canAccessProject(
    userId: string,
    projectId: string,
  ): Promise<boolean> {
    try {
      const teamId = await this.membership.getTeamIdOfProject(projectId);
      return await this.membership.isMember(userId, teamId);
    } catch (err) {
      if (err instanceof NotFoundException) return false;
      throw err;
    }
  }
}
