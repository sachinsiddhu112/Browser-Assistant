import {Controller,Get,Header,Module} from '@nestjs/common';
import {AccountsController} from './accounts';
import {browserAssistantHealth} from './health';

@Controller()
class HealthController {
 @Get('health') @Header('Cache-Control','no-store') health(){return browserAssistantHealth(process.env.RAILWAY_GIT_COMMIT_SHA);}
}

// The HTTP surface is account management and health only. Browser reasoning
// turns are exclusively accepted by the authenticated conversation WebSocket.
@Module({controllers:[HealthController,AccountsController]})
export class AppModule {}
