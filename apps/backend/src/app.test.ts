import 'reflect-metadata';
import {test} from 'node:test';
import * as assert from 'node:assert/strict';
import {NestFactory} from '@nestjs/core';
import {AppModule} from './app';

test('production HTTP module exposes health but not the retired command planner',async()=>{
 const app=await NestFactory.create(AppModule,{logger:false});
 try{
  await app.listen(0,'127.0.0.1');
  const url=await app.getUrl();
  const health=await fetch(url+'/health');
  assert.equal(health.status,200);
  for(const route of ['/planner/next','/planner/intent','/planner/objectives']){
   const response=await fetch(url+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({goal:'Scroll down'})});
   assert.equal(response.status,404,route);
  }
 }finally{await app.close()}
});
