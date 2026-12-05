import { NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayInit,
  OnGatewayConnection,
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
  /** Token'ın bitiş zamanı (JWT exp, saniye). */
  tokenExp?: number;
}

const userRoom = (userId: string) => `user:${userId}`;
const projectRoom = (projectId: string) => `project:${projectId}`;
const teamRoom = (teamId: string) => `team:${teamId}`;

export const WS_UNAUTHORIZED_MESSAGE =
  'Yetkisiz: geçersiz veya eksik token (handshake.auth.token).';

/**
 * Gerçek zamanlı görev olayları.
 * - Bağlanırken handshake.auth.token ile JWT doğrulanır; geçersizse bağlantı
 *   reddedilir (istemci 'connect_error' alır).
 * - Token'ın süresi dolunca sunucu 'auth:expired' gönderip bağlantıyı kapatır.
 * - 'join:project' yalnızca projenin ekibine üye olan kullanıcıyı odaya alır;
 *   aksi hâlde istemciye 'join:error' olayı gönderilir.
 * - Kullanıcı ekipten çıkarılınca ('membership:removed') veya rolü değişince
 *   ('membership:changed') o ekibin proje odalarından çıkarılır; istemci
 *   gerekiyorsa yeniden 'join:project' gönderir.
 * - Bağlantı, kullanıcının üye olduğu her ekibin 'team:<id>' odasına otomatik
 *   alınır. Proje (project:created/updated/deleted) ve ekip üyeliği
 *   (member:added/removed/updated) olayları bu odaya yayınlanır. Ekibe
 *   eklenen kullanıcı odaya alınır ve 'membership:added' alır; çıkarılan
 *   kullanıcı odadan çıkarılır.
 */
@WebSocketGateway({ cors: { origin: getFrontendUrl() } })
export class EventsGateway implements OnGatewayInit, OnGatewayConnection {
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

  /** Token süresi dolunca bağlantıyı kapatır. */
  handleConnection(client: Socket) {
    const data = client.data as SocketData;
    if (data.tokenExp) {
      const timer = setTimeout(
        () => {
          client.emit('auth:expired', { message: 'Oturum süresi doldu.' });
          client.disconnect(true);
        },
        Math.max(0, data.tokenExp * 1000 - Date.now()),
      );
      timer.unref();
      client.once('disconnect', () => clearTimeout(timer));
    }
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
        message: 'Bu projeye erişim yetkiniz yok.',
      });
      return;
    }

    await client.join(projectRoom(projectId));
    client.emit('joined', { projectId });
  }

  emitToProject(projectId: string, event: string, data: unknown) {
    this.server.to(projectRoom(projectId)).emit(event, data);
  }

  emitToTeam(teamId: string, event: string, data: unknown) {
    this.server.to(teamRoom(teamId)).emit(event, data);
  }

  /** Kullanıcının tüm bağlantılarını ekip odasına alır (ekip kurulunca / davet edilince). */
  joinTeamRoom(userId: string, teamId: string) {
    this.server.in(userRoom(userId)).socketsJoin(teamRoom(teamId));
  }

  /** Kullanıcının bağlantılarına kişisel olay gönderir (ör. 'membership:added'). */
  emitToUser(userId: string, event: string, data: unknown) {
    this.server.to(userRoom(userId)).emit(event, data);
  }

  /** Kullanıcının tüm bağlantılarını kapatır (ör. hesap silinince). */
  disconnectUser(userId: string) {
    this.server.in(userRoom(userId)).disconnectSockets(true);
  }

  /**
   * Kullanıcının tüm bağlantılarını ekibin proje odalarından çıkarır ve
   * kullanıcıya ilgili olayı ('membership:removed' / 'membership:changed') gönderir.
   */
  async leaveTeamRooms(
    userId: string,
    teamId: string,
    event: 'membership:removed' | 'membership:changed',
    payload: object,
  ) {
    const projects = await this.prisma.project.findMany({
      where: { teamId },
      select: { id: true },
    });
    const rooms = projects.map((p) => projectRoom(p.id));
    // Ekipten çıkan kullanıcı ekip olaylarını da artık almaz.
    if (event === 'membership:removed') rooms.push(teamRoom(teamId));
    if (rooms.length > 0) {
      this.server.in(userRoom(userId)).socketsLeave(rooms);
    }
    this.server.to(userRoom(userId)).emit(event, { teamId, ...payload });
  }

  private async authenticate(socket: Socket): Promise<void> {
    const auth = socket.handshake.auth as { token?: unknown };
    if (typeof auth.token !== 'string' || auth.token === '') {
      throw new Error('Token yok.');
    }
    const payload = await this.jwt.verifyAsync<{ sub: string; exp?: number }>(
      auth.token,
    );
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: publicUserSelect,
    });
    if (!user) throw new Error('Kullanıcı bulunamadı.');
    const data = socket.data as SocketData;
    data.user = user;
    data.tokenExp = payload.exp;

    // Odalara bağlantı tamamlanmadan katılınır; böylece istemci 'connect'
    // aldığında kişisel ve ekip olaylarını kaçırmaz.
    const teams = await this.prisma.teamMember.findMany({
      where: { userId: user.id },
      select: { teamId: true },
    });
    await socket.join([
      userRoom(user.id),
      ...teams.map((t) => teamRoom(t.teamId)),
    ]);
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
