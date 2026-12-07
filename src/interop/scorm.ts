import { Controller, Get, Param, ParseIntPipe, Res, StreamableFile } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { Roles } from '../common/api-key.guard';
import { zip } from '../core/formats/zip';
import { QuestionnaireService } from '../question/questionnaire.service';

@Controller('questionnaires')
export class ScormController {
  constructor(
    private readonly questionnaires: QuestionnaireService,
    private readonly config: ConfigService,
  ) {}
  @Roles('author')
  @Get(':id/scorm')
  async export(@Param('id', ParseIntPipe) id: number, @Res({ passthrough: true }) res: Response) {
    await this.questionnaires.findOne(id);
    const base = (
      this.config.get<string>('PUBLIC_URL') || `http://localhost:${this.config.get('PORT') || 3000}`
    ).replace(/\/$/, '');
    const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="qml-${id}" version="1.0" xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2"><metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion></metadata><organizations default="org"><organization identifier="org"><title>Questionnaire</title><item identifier="item" identifierref="resource"><title>Questionnaire</title></item></organization></organizations><resources><resource identifier="resource" type="webcontent" adlcp:scormtype="sco" href="index.html"><file href="index.html"/></resource></resources></manifest>`;
    const jsBase = JSON.stringify(base).replace(/</g, '\\u003c');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Questionnaire</title></head><body><script>
(function(){var w=window,api;while(w){try{if(w.API){api=w.API;break}if(w===w.parent)break;w=w.parent}catch(e){break}}if(api)api.LMSInitialize('');var p=document.createElement('qml-player');p.setAttribute('api',${jsBase});p.setAttribute('questionnaire',${JSON.stringify(String(id))});if(api)p.setAttribute('metadata',JSON.stringify({scorm:{studentId:api.LMSGetValue('cmi.core.student_id')}}));p.addEventListener('qml-complete',function(e){if(!api)return;var r=e.detail;api.LMSSetValue('cmi.core.score.raw',String(r.totalScore));api.LMSSetValue('cmi.core.score.max',String(r.maxScore));api.LMSSetValue('cmi.core.score.min','0');api.LMSSetValue('cmi.core.lesson_status',r.passed===true?'passed':r.passed===false?'failed':'completed');api.LMSCommit('');api.LMSFinish('')});document.body.appendChild(p);var s=document.createElement('script');s.type='module';s.src=${jsBase}+'/player/qml-player.js';document.head.appendChild(s)})();</script></body></html>`;
    res.setHeader('content-type', 'application/zip');
    res.setHeader('content-disposition', `attachment; filename="questionnaire-${id}-scorm.zip"`);
    return new StreamableFile(
      Buffer.from(zip({ 'imsmanifest.xml': manifest, 'index.html': html })),
    );
  }
}
