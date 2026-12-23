import 'reflect-metadata';
import {NestFactory} from '@nestjs/core';
import type {NestExpressApplication} from '@nestjs/platform-express';
import {AppModule} from './app';
import {installConversationSocket} from './conversation-socket';
async function bootstrap(){
 const app=await NestFactory.create<NestExpressApplication>(AppModule,{bodyParser:false});
 app.useBodyParser('json',{limit:'12kb'});
 const origin=process.env.PLANNER_EXTENSION_ORIGIN;
 if(origin){
  if(!/^chrome-extension:\/\/[a-p]{32}$/.test(origin))throw new Error('PLANNER_EXTENSION_ORIGIN must be the precise Chrome extension origin');
  app.enableCors({origin,methods:['GET','POST','DELETE','OPTIONS'],allowedHeaders:['authorization','content-type']});
 }
 const port=Number(process.env.PORT??3000);
 if(!Number.isInteger(port)||port<1||port>65535)throw new Error('PORT must be an integer from 1 to 65535');
 app.enableShutdownHooks();
 installConversationSocket(app.getHttpServer());
 await app.listen(port,process.env.HOST??'127.0.0.1');
}
void bootstrap().catch(error=>{console.error(error);process.exitCode=1});
