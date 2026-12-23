#import "CTApp.h"

// ctoffline://app/offline.html   the offline library page (bundled)
// ctoffline://stream/<id>        JSON like SoundCloud's stream-link API, for Cloudtune's mixer
// ctoffline://audio/<id>, art/<id>  a downloaded song and its artwork
// ctmedia://bg/video, bg/ytthumb  the custom background video / YouTube still
// Files are streamed in chunks with byte-range support, which media playback needs.
@implementation CTSchemeHandler {
  CTMain *_main;
  NSMutableSet *_stopped;
  dispatch_queue_t _io;
}

- (instancetype)initWithMain:(CTMain *)main {
  if ((self = [super init])) {
    _main = main;
    _stopped = [NSMutableSet new];
    _io = dispatch_queue_create("cloudtune.scheme", DISPATCH_QUEUE_CONCURRENT);
  }
  return self;
}

static NSDictionary *CORS(void) {
  return @{ @"Access-Control-Allow-Origin": @"*", @"Access-Control-Allow-Headers": @"Range", @"Access-Control-Expose-Headers": @"Content-Range, Content-Length" };
}

- (void)respond:(id<WKURLSchemeTask>)task status:(NSInteger)status headers:(NSDictionary *)headers body:(NSData *)body {
  NSMutableDictionary *h = [CORS() mutableCopy];
  [h addEntriesFromDictionary:headers ?: @{}];
  h[@"Content-Length"] = [NSString stringWithFormat:@"%lu", (unsigned long)body.length];
  [task didReceiveResponse:[[NSHTTPURLResponse alloc] initWithURL:task.request.URL statusCode:status HTTPVersion:@"HTTP/1.1" headerFields:h]];
  if (body.length) [task didReceiveData:body];
  [task didFinish];
}

- (void)webView:(WKWebView *)webView startURLSchemeTask:(id<WKURLSchemeTask>)task {
  NSURL *url = task.request.URL;
  NSString *scheme = url.scheme.lowercaseString, *host = url.host.lowercaseString ?: @"", *path = url.path ?: @"";
  if ([task.request.HTTPMethod isEqualToString:@"OPTIONS"]) return [self respond:task status:204 headers:nil body:nil];
  // The offline library loads its songs from its own origin (ctoffline://app/audio/<id>, …): the same
  // files as ctoffline://audio/<id>, but same-origin, so Web Audio always gets their sound.
  if ([scheme isEqualToString:@"ctoffline"] && [host isEqualToString:@"app"]) {
    NSArray *parts = [path componentsSeparatedByString:@"/"];
    if (parts.count >= 3 && [@[ @"audio", @"art", @"stream" ] containsObject:parts[1]]) {
      host = parts[1];
      path = [@"/" stringByAppendingString:[[parts subarrayWithRange:NSMakeRange(2, parts.count - 2)] componentsJoinedByString:@"/"]];
    }
  }

  if ([scheme isEqualToString:@"ctoffline"]) {
    if ([host isEqualToString:@"app"]) {
      NSString *name = path.lastPathComponent;
      NSURL *f = [name isEqualToString:@"offline.html"] ? [NSBundle.mainBundle URLForResource:@"offline" withExtension:@"html" subdirectory:@"web"] : nil;
      NSData *d = f ? [NSData dataWithContentsOfURL:f] : nil;
      if (!d) return [self respond:task status:404 headers:nil body:nil];
      return [self respond:task status:200 headers:@{ @"Content-Type": @"text/html; charset=utf-8", @"Cache-Control": @"no-cache" } body:d];
    }
    NSString *songId = [path hasPrefix:@"/"] ? [path substringFromIndex:1] : path;
    NSDictionary *e = [_main offlineEntry:songId];
    if (!e) return [self respond:task status:404 headers:nil body:nil];
    if ([host isEqualToString:@"stream"]) {
      NSString *audio = [NSString stringWithFormat:@"ctoffline://app/audio/%@%@", songId, [e[@"mime"] containsString:@"mp4"] ? @"?whole=1" : @""];
      NSData *json = [NSJSONSerialization dataWithJSONObject:@{ @"url": audio } options:0 error:nil];
      return [self respond:task status:200 headers:@{ @"Content-Type": @"application/json" } body:json];
    }
    if ([host isEqualToString:@"audio"]) return [self serve:[_main fileURL:e[@"audio"]] type:e[@"mime"] task:task];
    if ([host isEqualToString:@"art"] && [e[@"art"] length]) return [self serve:[_main fileURL:e[@"art"]] type:e[@"artMime"] task:task];
    return [self respond:task status:404 headers:nil body:nil];
  }

  if ([scheme isEqualToString:@"ctmedia"] && [host isEqualToString:@"bg"]) {
    if ([path isEqualToString:@"/ytthumb"]) return [self serve:[_main fileURL:@"youtube-background.jpg"] type:@"image/jpeg" task:task];
    NSDictionary *types = @{ @".mp4": @"video/mp4", @".m4v": @"video/mp4", @".webm": @"video/webm", @".mov": @"video/quicktime" };
    for (NSString *ext in @[ @".mp4", @".m4v", @".webm", @".mov" ]) {
      NSURL *f = [_main fileURL:[@"custom-background-video" stringByAppendingString:ext]];
      if ([NSFileManager.defaultManager fileExistsAtPath:f.path]) return [self serve:f type:types[ext] task:task];
    }
  }
  [self respond:task status:404 headers:nil body:nil];
}

- (void)webView:(WKWebView *)webView stopURLSchemeTask:(id<WKURLSchemeTask>)task {
  [_stopped addObject:task];
}

- (void)serve:(NSURL *)file type:(NSString *)type task:(id<WKURLSchemeTask>)task {
  unsigned long long size = file ? [[NSFileManager.defaultManager attributesOfItemAtPath:file.path error:nil] fileSize] : 0;
  NSFileHandle *fh = file ? [NSFileHandle fileHandleForReadingFromURL:file error:nil] : nil;
  if (!fh) return [self respond:task status:404 headers:nil body:nil];

  unsigned long long start = 0, end = size ? size - 1 : 0;
  NSInteger status = 200;
  NSString *range = [task.request valueForHTTPHeaderField:@"Range"];
  NSTextCheckingResult *m = range ? [[NSRegularExpression regularExpressionWithPattern:@"bytes=(\\d*)-(\\d*)" options:0 error:nil] firstMatchInString:range options:0 range:NSMakeRange(0, range.length)] : nil;
  if (m) {
    NSString *a = [range substringWithRange:[m rangeAtIndex:1]], *b = [range substringWithRange:[m rangeAtIndex:2]];
    if (a.length || b.length) {
      status = 206;
      if (a.length) {
        start = strtoull(a.UTF8String, NULL, 10);
        end = b.length ? MIN(strtoull(b.UTF8String, NULL, 10), size - 1) : size - 1;
      } else {
        unsigned long long suffix = strtoull(b.UTF8String, NULL, 10);
        start = suffix >= size ? 0 : size - suffix;
        end = size - 1;
      }
      if (!size || start >= size || start > end) {
        [fh closeFile];
        return [self respond:task status:416 headers:@{ @"Content-Range": [NSString stringWithFormat:@"bytes */%llu", size] } body:nil];
      }
    }
  }
  unsigned long long length = size ? end - start + 1 : 0;
  NSMutableDictionary *h = [CORS() mutableCopy];
  h[@"Content-Type"] = type ?: @"application/octet-stream";
  h[@"Content-Length"] = [NSString stringWithFormat:@"%llu", length];
  h[@"Accept-Ranges"] = @"bytes";
  h[@"Cache-Control"] = @"no-cache";
  if (status == 206) h[@"Content-Range"] = [NSString stringWithFormat:@"bytes %llu-%llu/%llu", start, end, size];
  [task didReceiveResponse:[[NSHTTPURLResponse alloc] initWithURL:task.request.URL statusCode:status HTTPVersion:@"HTTP/1.1" headerFields:h]];

  dispatch_async(_io, ^{
    [fh seekToFileOffset:start];
    unsigned long long left = length;
    __block BOOL stop = NO;
    while (left > 0 && !stop) {
      @autoreleasepool {
        NSData *chunk = [fh readDataOfLength:(NSUInteger)MIN(left, 512 * 1024ULL)];
        if (!chunk.length) break;
        left -= chunk.length;
        dispatch_sync(dispatch_get_main_queue(), ^{
          if ([self->_stopped containsObject:task]) stop = YES;
          else [task didReceiveData:chunk];
        });
      }
    }
    [fh closeFile];
    dispatch_async(dispatch_get_main_queue(), ^{
      if (![self->_stopped containsObject:task]) [task didFinish];
      [self->_stopped removeObject:task];
    });
  });
}

@end
