import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=name=>readFileSync(new URL('../android/app/src/'+name,import.meta.url),'utf8');
test('Android release excludes cleartext transport, app backups and the camera probe',()=>{
  const main=source('main/AndroidManifest.xml');
  assert.match(main,/android:usesCleartextTraffic="false"/);
  assert.match(main,/android:allowBackup="false"/);
  assert.doesNotMatch(main,/CameraProbe|POST_NOTIFICATIONS/);
  assert.match(source('debug/AndroidManifest.xml'),/android:permission="android.permission.DUMP"/);
  for (const rule of ['device-transfer','cloud-backup']) {
    const content=source('main/res/xml/data_extraction_rules.xml').split('<'+rule+'>')[1].split('</'+rule+'>')[0];
    for(const domain of ['file','database','sharedpref','external']) assert.ok(content.includes('domain="'+domain+'" path="."'));
  }
  const paths=source('main/res/xml/file_paths.xml');
  assert.doesNotMatch(paths,/<(?:root|external)-path\b/);
  assert.match(paths,/<files-path[^>]+path="BusData\/"/);
});
