// Writes tests/pro-config-preview.html: the site with made-up matches, for looking at the esports page without a token.
const fs=require('node:fs'),fixture=require('../tests/esports-fixture.cjs');
const paths=['matches/running','matches/upcoming','matches/past','events','tournament/21/brackets','tournament/20/matches','tournament/20/standings','tournament/21/rosters'];
const answers=Object.fromEntries([...paths,...Array.from({length:40},(_,i)=>'match/'+(i+11))].map(p=>[p,fixture(p)]));
const mock=`<script>{const answers=${JSON.stringify(answers).replace(/</g,'\\u003c')},real=window.fetch.bind(window);window.fetch=(url,options)=>{const path=String(url).split('?')[0];if(path.startsWith('/api/esports/'))return Promise.resolve(Response.json(answers[path.slice(13)]||{status:'ok',data:[]}));if(path==='/api/account')return Promise.resolve(Response.json({authenticated:true,username:'TEST PREVIEW',persistent_storage:true}));if(path.startsWith('/api/'))return Promise.resolve(Response.json({items:[]}));return real(url,options)}}</script>`;
fs.writeFileSync('tests/pro-config-preview.html',fs.readFileSync('static/index.html','utf8').replace('</head>',()=>mock+'</head>'));
console.log('TEST FIXTURE: /tests/pro-config-preview.html');
