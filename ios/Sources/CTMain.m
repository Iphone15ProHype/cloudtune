#import "CTApp.h"
#import <arpa/inet.h>

static id CTPlain(JSValue *v);

// Cloudtune on a PC on the same network: found by Bonjour (_cloudtune._tcp, see src/remote.js), its
// address handed to main.js (__remoteFound / __remoteLost), which connects and syncs.
@interface CTRemoteBrowser : NSObject <NSNetServiceBrowserDelegate, NSNetServiceDelegate>
@property (nonatomic, copy) void (^found)(NSString *name, NSString *host, NSInteger port, NSString *pcId);
@property (nonatomic, copy) void (^lost)(NSString *name);
- (void)start;
@end

@implementation CTRemoteBrowser {
  NSNetServiceBrowser *_browser;
  NSMutableArray<NSNetService *> *_services;
}
- (void)start {
  _services = [NSMutableArray new];
  _browser = [NSNetServiceBrowser new];
  _browser.delegate = self;
  [_browser searchForServicesOfType:@"_cloudtune._tcp." inDomain:@"local."];
  // Search again now and then: a PC that restarted or changed address is found again quickly.
  [NSTimer scheduledTimerWithTimeInterval:45 repeats:YES block:^(NSTimer *t) {
    [self->_browser stop];
    [self->_browser searchForServicesOfType:@"_cloudtune._tcp." inDomain:@"local."];
  }];
}
- (void)netServiceBrowser:(NSNetServiceBrowser *)b didFindService:(NSNetService *)s moreComing:(BOOL)more {
  [_services addObject:s];
  s.delegate = self;
  [s resolveWithTimeout:8];
}
- (void)netServiceBrowser:(NSNetServiceBrowser *)b didRemoveService:(NSNetService *)s moreComing:(BOOL)more {
  if (self.lost) self.lost(s.name ?: @"");
  [_services removeObject:s];
}
- (void)netServiceBrowser:(NSNetServiceBrowser *)b didNotSearch:(NSDictionary *)err {
  // (Local network access refused, or no network.) Try again in a while.
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(30 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    [self->_browser stop];
    [self->_browser searchForServicesOfType:@"_cloudtune._tcp." inDomain:@"local."];
  });
}
- (void)netServiceDidResolveAddress:(NSNetService *)s {
  NSString *host = nil;
  for (NSData *d in s.addresses) {
    const struct sockaddr *sa = d.bytes;
    if (d.length >= sizeof(struct sockaddr_in) && sa->sa_family == AF_INET) {
      char buf[INET_ADDRSTRLEN];
      if (inet_ntop(AF_INET, &((const struct sockaddr_in *)sa)->sin_addr, buf, sizeof buf)) host = @(buf);
      break;
    }
  }
  if (!host) return;
  NSDictionary *txt = s.TXTRecordData ? [NSNetService dictionaryFromTXTRecordData:s.TXTRecordData] : @{};
  NSData *idData = txt[@"id"];
  NSString *pcId = idData ? [[NSString alloc] initWithData:idData encoding:NSUTF8StringEncoding] : @"";
  if (self.found) self.found(s.name ?: @"PC", host, s.port, pcId ?: @"");
}
- (void)netService:(NSNetService *)s didNotResolve:(NSDictionary *)err {
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(10 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    if ([self->_services containsObject:s]) [s resolveWithTimeout:8];
  });
}
@end

@implementation CTMain {
  JSContext *_ctx;
  __weak CTWebController *_controller;
  NSMutableDictionary<NSNumber *, CTReply> *_replies;
  NSMutableDictionary<NSNumber *, NSTimer *> *_timers;
  NSURLSession *_session;
  NSInteger _replySeq;
  CTRemoteBrowser *_remote;
}

- (instancetype)initWithController:(CTWebController *)controller {
  if (!(self = [super init])) return nil;
  _controller = controller;
  _replies = [NSMutableDictionary new];
  _timers = [NSMutableDictionary new];
  _frameVars = @"";
  NSFileManager *fm = NSFileManager.defaultManager;
  _dataDir = [[fm URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject URLByAppendingPathComponent:@"Cloudtune" isDirectory:YES];
  _docsDir = [fm URLsForDirectory:NSDocumentDirectory inDomains:NSUserDomainMask].firstObject;
  [fm createDirectoryAtURL:_dataDir withIntermediateDirectories:YES attributes:nil error:nil];
  [fm createDirectoryAtURL:_docsDir withIntermediateDirectories:YES attributes:nil error:nil];
  // The app's settings and caches aren't user documents; keep them out of iCloud backups' way.
  [_dataDir setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];

  NSURLSessionConfiguration *cfg = NSURLSessionConfiguration.defaultSessionConfiguration;
  cfg.HTTPCookieStorage = nil;
  cfg.HTTPShouldSetCookies = NO;
  cfg.URLCache = nil;
  cfg.HTTPMaximumConnectionsPerHost = 6;
  _session = [NSURLSession sessionWithConfiguration:cfg];

  [self startContext];
  return self;
}

#pragma mark - JavaScript context

- (void)startContext {
  _ctx = [JSContext new];
  _ctx.name = @"Cloudtune main";
  _ctx.exceptionHandler = ^(JSContext *c, JSValue *e) {
    NSLog(@"[main] uncaught: %@ %@", e, e[@"stack"]);
  };
  __weak CTMain *w = self;
  JSValue *n = [JSValue valueWithNewObjectInContext:_ctx];
  n[@"version"] = [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"] ?: @"0";
  n[@"log"] = ^(NSString *s) { NSLog(@"[main] %@", s); };
  n[@"async"] = ^(NSString *op, JSValue *args, JSValue *cid) {
    NSArray *a = [args toArray] ?: @[];
    [w async:op args:a id:[cid toInt32]];
  };
  n[@"reply"] = ^(JSValue *rid, JSValue *ok, JSValue *value) {
    CTMain *s = w;
    if (!s) return;
    NSNumber *k = @([rid toInt32]);
    CTReply reply = s->_replies[k];
    [s->_replies removeObjectForKey:k];
    if (!reply) return;
    if ([ok toBool]) reply(CTPlain(value), nil);
    else reply(nil, [value toString]);
  };
  n[@"timer"] = ^(JSValue *tid, JSValue *ms, JSValue *repeat) {
    CTMain *s = w;
    if (!s) return;
    NSNumber *k = @([tid toInt32]);
    BOOL rep = [repeat toBool];
    NSTimer *t = [NSTimer timerWithTimeInterval:MAX(0.001, [ms toDouble] / 1000.0) repeats:rep block:^(NSTimer *timer) {
      CTMain *me = w;
      if (!me) return [timer invalidate];
      if (!rep) [me->_timers removeObjectForKey:k];
      [me->_ctx[@"__fire"] callWithArguments:@[ k ]];
    }];
    [NSRunLoop.mainRunLoop addTimer:t forMode:NSRunLoopCommonModes];
    s->_timers[k] = t;
  };
  n[@"cancelTimer"] = ^(JSValue *tid) {
    CTMain *s = w;
    NSNumber *k = @([tid toInt32]);
    [s->_timers[k] invalidate];
    [s->_timers removeObjectForKey:k];
  };
  // Files: paths are relative to the data folder, or "docs:..." for the Files-app folder.
  n[@"read"] = ^id (NSString *p) {
    NSURL *u = [w fileURL:p];
    NSString *s = u ? [NSString stringWithContentsOfURL:u encoding:NSUTF8StringEncoding error:nil] : nil;
    return s ?: (id)NSNull.null;
  };
  n[@"write"] = ^BOOL (NSString *p, NSString *text) {
    NSURL *u = [w fileURL:p];
    if (!u || ![text isKindOfClass:NSString.class]) return NO;
    [NSFileManager.defaultManager createDirectoryAtURL:u.URLByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
    return [text writeToURL:u atomically:YES encoding:NSUTF8StringEncoding error:nil];
  };
  n[@"remove"] = ^BOOL (NSString *p) {
    NSURL *u = [w fileURL:p];
    return u && [NSFileManager.defaultManager removeItemAtURL:u error:nil];
  };
  n[@"exists"] = ^BOOL (NSString *p) {
    NSURL *u = [w fileURL:p];
    return u && [NSFileManager.defaultManager fileExistsAtPath:u.path];
  };
  n[@"mkdir"] = ^BOOL (NSString *p) {
    NSURL *u = [w fileURL:p];
    return u && [NSFileManager.defaultManager createDirectoryAtURL:u withIntermediateDirectories:YES attributes:nil error:nil];
  };
  n[@"rename"] = ^BOOL (NSString *from, NSString *to) {
    NSURL *a = [w fileURL:from], *b = [w fileURL:to];
    if (!a || !b) return NO;
    NSFileManager *fm = NSFileManager.defaultManager;
    [fm createDirectoryAtURL:b.URLByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
    [fm removeItemAtURL:b error:nil];
    return [fm moveItemAtURL:a toURL:b error:nil];
  };
  n[@"concat"] = ^double (JSValue *list, NSString *dest) {
    return [w concat:[list toArray] to:dest];
  };
  // The window.
  n[@"send"] = ^(NSString *ch, JSValue *data) {
    CTMain *s = w;
    [s->_controller emit:ch data:CTPlain(data)];
  };
  n[@"navigate"] = ^(NSString *kind) {
    CTMain *s = w;
    [s->_controller navigate:kind];
  };
  n[@"openExternal"] = ^(NSString *url) {
    NSURL *u = [NSURL URLWithString:url];
    if (u && ([u.scheme isEqualToString:@"https"] || [u.scheme isEqualToString:@"http"])) [UIApplication.sharedApplication openURL:u options:@{} completionHandler:nil];
  };
  n[@"titlebar"] = ^(NSString *color) {
    CTMain *s = w;
    [s->_controller setBarColor:color];
  };
  n[@"frameVars"] = ^(NSString *vars, JSValue *still) {
    CTMain *s = w;
    s.frameVars = [vars isKindOfClass:NSString.class] ? vars : @"";
    s.frameStill = [still toBool];
  };
  n[@"safeMode"] = ^BOOL {
    CTMain *s = w;
    return s && s->_controller.safeMode;
  };
  n[@"event"] = ^(NSString *line) {
    [w log:[line isKindOfClass:NSString.class] ? line : @""];
  };
  _ctx[@"native"] = n;

  NSURL *src = [NSBundle.mainBundle URLForResource:@"main" withExtension:@"js" subdirectory:@"web"];
  NSString *code = [NSString stringWithContentsOfURL:src encoding:NSUTF8StringEncoding error:nil];
  [_ctx evaluateScript:code ?: @"" withSourceURL:[NSURL URLWithString:@"cloudtune://main.js"]];

  _remote = [CTRemoteBrowser new];
  __weak CTMain *wm = self;
  _remote.found = ^(NSString *name, NSString *host, NSInteger port, NSString *pcId) {
    CTMain *s = wm;
    if (s) [s->_ctx[@"__remoteFound"] callWithArguments:@[ name, host, @(port), pcId ]];
  };
  _remote.lost = ^(NSString *name) {
    CTMain *s = wm;
    if (s) [s->_ctx[@"__remoteLost"] callWithArguments:@[ name ]];
  };
  [_remote start];
}

// A JS value as property-list objects (what WebKit's reply handlers and scripts accept).
static id CTPlain(JSValue *v) {
  if (!v || [v isUndefined] || [v isNull]) return NSNull.null;
  id o = [v toObject];
  return o ?: NSNull.null;
}

- (void)resolve:(NSInteger)cid ok:(BOOL)ok value:(id)value {
  [_ctx[@"__resolve"] callWithArguments:@[ @(cid), @(ok), value ?: NSNull.null ]];
}

#pragma mark - Paths

- (NSURL *)fileURL:(NSString *)path {
  if (![path isKindOfClass:NSString.class] || !path.length) return nil;
  NSURL *base = _dataDir;
  if ([path hasPrefix:@"docs:"]) {
    base = _docsDir;
    path = [path substringFromIndex:5];
  }
  if ([path hasPrefix:@"/"] || [path containsString:@"\\"]) return nil;
  for (NSString *part in [path componentsSeparatedByString:@"/"]) if ([part isEqualToString:@".."]) return nil;
  return [base URLByAppendingPathComponent:path];
}

- (double)concat:(NSArray *)parts to:(NSString *)dest {
  NSURL *out = [self fileURL:dest];
  if (!out) return 0;
  NSFileManager *fm = NSFileManager.defaultManager;
  [fm createDirectoryAtURL:out.URLByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
  [fm removeItemAtURL:out error:nil];
  if (![fm createFileAtPath:out.path contents:nil attributes:nil]) return 0;
  NSFileHandle *h = [NSFileHandle fileHandleForWritingToURL:out error:nil];
  if (!h) return 0;
  unsigned long long total = 0;
  for (NSString *p in parts) {
    NSURL *u = [self fileURL:p];
    NSFileHandle *in = u ? [NSFileHandle fileHandleForReadingFromURL:u error:nil] : nil;
    if (!in) {
      [h closeFile];
      [fm removeItemAtURL:out error:nil];
      return 0;
    }
    for (;;) {
      @autoreleasepool {
        NSData *chunk = [in readDataOfLength:1 << 20];
        if (!chunk.length) break;
        [h writeData:chunk];
        total += chunk.length;
      }
    }
    [in closeFile];
  }
  [h closeFile];
  return (double)total;
}

- (NSString *)settingsJSON {
  NSString *s = [NSString stringWithContentsOfURL:[_dataDir URLByAppendingPathComponent:@"settings.json"] encoding:NSUTF8StringEncoding error:nil];
  return s ?: @"";
}

#pragma mark - Async operations (each resolves a promise in main.js)

- (void)async:(NSString *)op args:(NSArray *)args id:(NSInteger)cid {
  __weak CTMain *w = self;
  void (^done)(BOOL, id) = ^(BOOL ok, id value) {
    dispatch_async(dispatch_get_main_queue(), ^{ [w resolve:cid ok:ok value:value]; });
  };
  NSString *a0 = args.count > 0 && [args[0] isKindOfClass:NSString.class] ? args[0] : @"";
  if ([op isEqualToString:@"fetch"]) return [self fetch:a0 options:args.count > 1 && [args[1] isKindOfClass:NSDictionary.class] ? args[1] : @{} done:done];
  if ([op isEqualToString:@"cookie"]) {
    return [WKWebsiteDataStore.defaultDataStore.httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *all) {
      NSHTTPCookie *found = nil;
      for (NSHTTPCookie *c in all) {
        if (![c.name isEqualToString:a0] || ![c.domain hasSuffix:@"soundcloud.com"]) continue;
        if (c.expiresDate && c.expiresDate.timeIntervalSinceNow < 0) continue;
        found = c;
      }
      done(YES, found.value.length ? found.value : NSNull.null);
    }];
  }
  if ([op isEqualToString:@"setCookie"]) {
    NSString *value = args.count > 1 ? [args[1] description] : @"";
    double maxAge = args.count > 2 ? [args[2] doubleValue] : 365 * 24 * 3600;
    NSHTTPCookie *c = [NSHTTPCookie cookieWithProperties:@{
      NSHTTPCookieName: a0, NSHTTPCookieValue: value, NSHTTPCookieDomain: @".soundcloud.com", NSHTTPCookiePath: @"/",
      NSHTTPCookieSecure: @"TRUE", NSHTTPCookieExpires: [NSDate dateWithTimeIntervalSinceNow:maxAge]
    }];
    if (!c) return done(NO, @"bad cookie");
    return [WKWebsiteDataStore.defaultDataStore.httpCookieStore setCookie:c completionHandler:^{ done(YES, @YES); }];
  }
  if ([op isEqualToString:@"removeCookie"]) {
    WKHTTPCookieStore *store = WKWebsiteDataStore.defaultDataStore.httpCookieStore;
    return [store getAllCookies:^(NSArray<NSHTTPCookie *> *all) {
      dispatch_group_t g = dispatch_group_create();
      for (NSHTTPCookie *c in all) {
        if (![c.name isEqualToString:a0] || ![c.domain hasSuffix:@"soundcloud.com"]) continue;
        dispatch_group_enter(g);
        [store deleteCookie:c completionHandler:^{ dispatch_group_leave(g); }];
      }
      dispatch_group_notify(g, dispatch_get_main_queue(), ^{ done(YES, @YES); });
    }];
  }
  if ([op isEqualToString:@"shrink"]) {
    CGFloat maxPx = args.count > 1 ? [args[1] doubleValue] : 1600;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
      NSRange comma = [a0 rangeOfString:@","];
      NSData *data = comma.location == NSNotFound ? nil : [[NSData alloc] initWithBase64EncodedString:[a0 substringFromIndex:comma.location + 1] options:NSDataBase64DecodingIgnoreUnknownCharacters];
      UIImage *img = data ? [UIImage imageWithData:data] : nil;
      if (!img) return done(NO, @"not an image");
      CGSize sz = img.size;
      CGFloat k = MIN(1, maxPx / MAX(sz.width, sz.height));
      CGSize to = CGSizeMake(floor(sz.width * k), floor(sz.height * k));
      UIGraphicsImageRendererFormat *fmt = [UIGraphicsImageRendererFormat defaultFormat];
      fmt.scale = 1;
      fmt.opaque = YES;
      UIImage *out = [[[UIGraphicsImageRenderer alloc] initWithSize:to format:fmt] imageWithActions:^(UIGraphicsImageRendererContext *c) {
        [img drawInRect:CGRectMake(0, 0, to.width, to.height)];
      }];
      NSData *jpg = UIImageJPEGRepresentation(out, .85);
      done(jpg != nil, jpg ? [@"data:image/jpeg;base64," stringByAppendingString:[jpg base64EncodedStringWithOptions:0]] : @"encode failed");
    });
    return;
  }
  if ([op isEqualToString:@"color"] || [op isEqualToString:@"blur"]) {
    NSURL *u = [NSURL URLWithString:a0];
    if (!u) return done(NO, @"bad url");
    BOOL blur = [op isEqualToString:@"blur"];
    int radius = args.count > 1 ? [args[1] intValue] : 3;
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:u];
    req.timeoutInterval = 8;
    [[_session dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *res, NSError *err) {
      if (err || !data.length) return done(NO, err.localizedDescription ?: @"no data");
      id out = blur ? CTBlurredArt(data, radius) : CTArtworkColor(data);
      done(YES, out ?: NSNull.null);
    }] resume];
    return;
  }
  done(NO, [@"unknown op " stringByAppendingString:op]);
}

// fetch(url, { method, headers, body, timeout (s), saveTo }) -> { status, ok, text } or { status, ok, size }.
- (void)fetch:(NSString *)url options:(NSDictionary *)o done:(void (^)(BOOL, id))done {
  NSURL *u = [NSURL URLWithString:url];
  if (!u || !([u.scheme isEqualToString:@"https"] || [u.scheme isEqualToString:@"http"])) return done(NO, @"bad url");
  NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:u];
  if ([o[@"method"] isKindOfClass:NSString.class]) req.HTTPMethod = o[@"method"];
  if ([o[@"headers"] isKindOfClass:NSDictionary.class]) for (NSString *k in o[@"headers"]) [req setValue:[o[@"headers"][k] description] forHTTPHeaderField:k];
  if ([o[@"body"] isKindOfClass:NSString.class]) req.HTTPBody = [o[@"body"] dataUsingEncoding:NSUTF8StringEncoding];
  req.timeoutInterval = [o[@"timeout"] doubleValue] > 0 ? [o[@"timeout"] doubleValue] : 60;
  NSString *saveTo = [o[@"saveTo"] isKindOfClass:NSString.class] ? o[@"saveTo"] : nil;
  if (saveTo) {
    NSURL *dest = [self fileURL:saveTo];
    if (!dest) return done(NO, @"bad path");
    [[_session downloadTaskWithRequest:req completionHandler:^(NSURL *loc, NSURLResponse *res, NSError *err) {
      if (err) return done(NO, err.localizedDescription);
      NSInteger status = [res isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)res).statusCode : 0;
      BOOL ok = status >= 200 && status < 300;
      unsigned long long size = 0;
      if (ok && loc) {
        NSFileManager *fm = NSFileManager.defaultManager;
        [fm createDirectoryAtURL:dest.URLByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
        [fm removeItemAtURL:dest error:nil];
        NSError *moveErr = nil;
        if (![fm moveItemAtURL:loc toURL:dest error:&moveErr]) return done(NO, moveErr.localizedDescription ?: @"save failed");
        size = [[fm attributesOfItemAtPath:dest.path error:nil] fileSize];
      }
      done(YES, @{ @"status": @(status), @"ok": @(ok), @"size": @(size) });
    }] resume];
    return;
  }
  [[_session dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *res, NSError *err) {
    if (err) return done(NO, err.localizedDescription);
    NSInteger status = [res isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)res).statusCode : 0;
    NSString *text = data ? ([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: [[NSString alloc] initWithData:data encoding:NSISOLatin1StringEncoding]) : @"";
    done(YES, @{ @"status": @(status), @"ok": @(status >= 200 && status < 300), @"text": text ?: @"" });
  }] resume];
}

#pragma mark - Event log

- (void)log:(NSString *)line {
  static NSDateFormatter *fmt;
  if (!fmt) {
    fmt = [NSDateFormatter new];
    fmt.dateFormat = @"yyyy-MM-dd HH:mm:ss.SSS";
  }
  NSString *text = [NSString stringWithFormat:@"%@  %@\n", [fmt stringFromDate:NSDate.date], line];
  NSLog(@"[cloudtune] %@", line);
  NSURL *dir = [_docsDir URLByAppendingPathComponent:@"Support" isDirectory:YES];
  NSURL *f = [dir URLByAppendingPathComponent:@"Cloudtune log.txt"];
  NSFileManager *fm = NSFileManager.defaultManager;
  [fm createDirectoryAtURL:dir withIntermediateDirectories:YES attributes:nil error:nil];
  // Keep it small: when it passes 256 KB, only the newest half stays.
  unsigned long long size = [[fm attributesOfItemAtPath:f.path error:nil] fileSize];
  if (size > 256 * 1024) {
    NSData *all = [NSData dataWithContentsOfURL:f];
    [[all subdataWithRange:NSMakeRange(all.length / 2, all.length - all.length / 2)] writeToURL:f atomically:YES];
  }
  NSFileHandle *h = [NSFileHandle fileHandleForWritingToURL:f error:nil];
  if (!h) {
    [text writeToURL:f atomically:YES encoding:NSUTF8StringEncoding error:nil];
    return;
  }
  [h seekToEndOfFile];
  [h writeData:[text dataUsingEncoding:NSUTF8StringEncoding]];
  [h closeFile];
}

#pragma mark - IPC from the page

- (void)invoke:(NSString *)channel args:(NSArray *)args reply:(CTReply)reply {
  if (![channel isKindOfClass:NSString.class]) return reply(nil, @"bad channel");
  NSNumber *k = @(++_replySeq);
  _replies[k] = [reply copy];
  [_ctx[@"__invoke"] callWithArguments:@[ k, channel, [args isKindOfClass:NSArray.class] ? args : @[] ]];
}

- (void)send:(NSString *)channel args:(NSArray *)args {
  if (![channel isKindOfClass:NSString.class]) return;
  [_ctx[@"__send"] callWithArguments:@[ channel, [args isKindOfClass:NSArray.class] ? args : @[] ]];
}

- (void)setClientId:(NSString *)clientId {
  if ([clientId isKindOfClass:NSString.class] && clientId.length) [_ctx[@"__setClientId"] callWithArguments:@[ clientId ]];
}

- (NSDictionary *)offlineEntry:(NSString *)songId {
  id e = [[_ctx[@"__offlineEntry"] callWithArguments:@[ songId ?: @"" ]] toObject];
  return [e isKindOfClass:NSDictionary.class] ? e : nil;
}

@end
