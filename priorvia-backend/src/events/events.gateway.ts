import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { getFrontendUrl } from '../config/cors.config';

@WebSocketGateway({ cors: { origin: getFrontendUrl() } })
export class EventsGateway {
  @WebSocketServer()
  server: Server;

  @SubscribeMessage('join:project')
  handleJoinProject(
    @MessageBody() projectId: string,
    @ConnectedSocket() client: Socket,
  ) {
    client.join(`project:${projectId}`);
    client.emit('joined', { projectId });
  }

  emitToProject(projectId: string, event: string, data: any) {
    this.server.to(`project:${projectId}`).emit(event, data);
  }
}
