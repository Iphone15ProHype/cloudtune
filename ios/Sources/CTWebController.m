#import "CTApp.h"
#import <AVFoundation/AVFoundation.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import <MediaPlayer/MediaPlayer.h>

// Turns on a WebKit feature by its key (e.g. MediaSessionEnabled) when this iOS has it but leaves it
// off in apps. Says whether the feature was found.
static BOOL CTEnableWebFeature(WKPreferences *prefs, NSString *key) {
  for (NSArray *pair in @[ @[ @"_features", @"_setEnabled:forFeature:" ], @[ @"_experimentalFeatures", @"_setEnabled:forExperimentalFeature:" ] ]) {
    SEL list = NSSelectorFromString(pair[0]), set = NSSelectorFromString(pair[1]);
    if (![WKPreferences respondsToSelector:list] || ![prefs respondsToSelector:set]) continue;
    NSArray *features = ((NSArray *(*)(id, SEL))objc_msgSend)(WKPreferences.class, list);
    for (id f in features) {
      NSString *k = nil;
      @try { k = [f valueForKey:@"key"]; } @catch (NSException *e) {}
      if ([k isKindOfClass:NSString.class] && [k isEqualToString:key]) {
        ((void (*)(id, SEL, BOOL, id))objc_msgSend)(prefs, set, YES, f);
        return YES;
      }
    }
  }
  return NO;
}

// The Search tab focuses the page's search box; WebKit only brings up the keyboard for focus that
// comes from a tap on the page, so for a moment after the tab is pressed, focus counts as one.
// This hooks WebKit's focus handler when its known form (5 arguments) exists, otherwise nothing changes.
static NSTimeInterval CTFocusAllowedUntil = 0;
static void CTAllowKeyboardFromTabs(void) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    Class cls = NSClassFromString(@"WKContentView");
    if (!cls) return;
    unsigned int n = 0;
    Method *methods = class_copyMethodList(cls, &n);
    for (unsigned int i = 0; i < n; i++) {
      Method m = methods[i];
      NSString *name = NSStringFromSelector(method_getName(m));
      if (![name hasPrefix:@"_elementDidFocus:userIsInteracting:blurPreviousNode:"] || method_getNumberOfArguments(m) != 7) continue;
      typedef void (*Focus)(id, SEL, void *, BOOL, BOOL, uint64_t, id);
      Focus original = (Focus)method_getImplementation(m);
      SEL sel = method_getName(m);
      method_setImplementation(m, imp_implementationWithBlock(^(id me, void *info, BOOL interacting, BOOL blur, uint64_t changes, id obj) {
        BOOL allow = interacting || NSDate.date.timeIntervalSince1970 < CTFocusAllowedUntil;
        original(me, sel, info, allow, blur, changes, obj);
      }));
      break;
    }
    free(methods);
  });
}

static NSString *const kHome = @"https://soundcloud.com/discover";
static NSString *const kOffline = @"ctoffline://app/offline.html";
// Safari on a Mac, so SoundCloud serves the desktop site Cloudtune themes.
static NSString *const kUserAgent = @"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15";

static BOOL CTHostIn(NSString *host, NSArray<NSString *> *domains) {
  host = host.lowercaseString;
  for (NSString *d in domains) if ([host isEqualToString:d] || [host hasSuffix:[@"." stringByAppendingString:d]]) return YES;
  return NO;
}
// Same lists as main.js: what the main window may navigate to, and which popups open in the app.
static NSArray *NavHosts(void) { return @[ @"soundcloud.com", @"captcha-delivery.com", @"datadome.co" ]; }
static NSArray *PopupHosts(void) { return @[ @"soundcloud.com", @"google.com", @"apple.com", @"facebook.com", @"captcha-delivery.com", @"datadome.co" ]; }

static UIColor *CTParseColor(NSString *s) {
  s = [s stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet].lowercaseString;
  unsigned int r = 0, g = 0, b = 0, a = 255;
  if ([s hasPrefix:@"#"]) {
    NSString *hex = [s substringFromIndex:1];
    if (hex.length == 3 || hex.length == 4) {
      NSMutableString *full = [NSMutableString new];
      for (NSUInteger i = 0; i < hex.length; i++) [full appendFormat:@"%C%C", [hex characterAtIndex:i], [hex characterAtIndex:i]];
      hex = full;
    }
    unsigned long long v = 0;
    if (![[NSScanner scannerWithString:hex] scanHexLongLong:&v]) return nil;
    if (hex.length == 6) r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
    else if (hex.length == 8) r = (v >> 24) & 255, g = (v >> 16) & 255, b = (v >> 8) & 255, a = v & 255;
    else return nil;
  } else if ([s hasPrefix:@"rgb"]) {
    NSArray *nums = [[s componentsSeparatedByCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"0123456789."].invertedSet] filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"length > 0"]];
    if (nums.count < 3) return nil;
    r = [nums[0] intValue], g = [nums[1] intValue], b = [nums[2] intValue];
    if (nums.count > 3) a = (unsigned int)lround([nums[3] doubleValue] * ([nums[3] doubleValue] <= 1 ? 255 : 1));
  } else return nil;
  if (a < 20) return UIColor.blackColor;
  return [UIColor colorWithRed:r / 255.0 green:g / 255.0 blue:b / 255.0 alpha:1];
}

// Sign-in popups (Google, Apple, Facebook, SoundCloud) as a sheet.
@interface CTPopupController : UIViewController
@property (nonatomic, strong) WKWebView *web;
@end

@implementation CTPopupController
- (void)viewDidLoad {
  [super viewDidLoad];
  self.view.backgroundColor = UIColor.whiteColor;
  self.web.translatesAutoresizingMaskIntoConstraints = NO;
  [self.view addSubview:self.web];
  [NSLayoutConstraint activateConstraints:@[
    [self.web.topAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.topAnchor],
    [self.web.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],
    [self.web.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
    [self.web.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
  ]];
  self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemDone target:self action:@selector(close)];
  [self.web addObserver:self forKeyPath:@"title" options:NSKeyValueObservingOptionInitial context:nil];
}
- (void)observeValueForKeyPath:(NSString *)keyPath ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
  self.title = self.web.title.length ? self.web.title : @"Sign in";
}
- (void)dealloc {
  [self.web removeObserver:self forKeyPath:@"title"];
}
- (void)close {
  [self.navigationController dismissViewControllerAnimated:YES completion:nil];
}
@end

// Sign in: SoundCloud's desktop sign-in (the same one the PC app uses, so its login cookie is set
// for soundcloud.com and shared with the app) in a sheet, with only the sign-in form shown, full
// size. The sheet closes by itself once a new login cookie appears.
static NSString *const kPhoneUserAgent = @"Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
static NSString *const kSignInCSS = @"html,body{background:#121212!important;overflow:hidden!important}"
  "body *{visibility:hidden!important}"
  ".webAuthContainerWrapper,.webAuthContainerWrapper *{visibility:visible!important}"
  ".webAuthContainerWrapper{position:fixed!important;top:0!important;left:0!important;right:0!important;bottom:0!important;width:100vw!important;height:100%!important;max-width:none!important;z-index:2147483647!important;background:#121212!important}"
  ".webAuthContainerWrapper iframe{position:absolute!important;top:0!important;left:0!important;width:460px!important;height:calc(100% / var(--ct-s, 1))!important;max-width:none!important;margin:0!important;border:0!important;transform:scale(var(--ct-s, 1))!important;transform-origin:0 0!important}";
// SoundCloud's form is a fixed 450 points wide: it's scaled to the sheet's width.

@interface CTSignInController : UIViewController <UIAdaptivePresentationControllerDelegate>
@property (nonatomic, strong) WKWebView *web;
@property (nonatomic, copy) void (^finished)(BOOL signedIn);
@end

@implementation CTSignInController {
  NSTimer *_poll;
  NSString *_before;
  UIActivityIndicatorView *_spin;
  BOOL _done;
}
+ (NSString *)jsString:(NSString *)s {
  NSData *d = [NSJSONSerialization dataWithJSONObject:@[ s ] options:0 error:nil];
  NSString *arr = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
  return [arr substringWithRange:NSMakeRange(1, arr.length - 2)];
}
+ (void)setUp:(WKWebViewConfiguration *)cfg {
  NSString *js = [NSString stringWithFormat:@"if (location.hostname === 'soundcloud.com') (() => { const css = %@; const add = () => { if (!document.documentElement) return false; document.documentElement.style.setProperty('--ct-s', String(Math.min(1, innerWidth / 460))); if (!document.getElementById('ct-signin-css')) { const st = document.createElement('style'); st.id = 'ct-signin-css'; st.textContent = css; (document.head || document.documentElement).appendChild(st); } let m = document.querySelector('meta[name=viewport]'); if (!m && document.head) { m = document.createElement('meta'); m.name = 'viewport'; document.head.appendChild(m); } if (m) m.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no'; return true; }; if (!add()) { const t = setInterval(() => add() && clearInterval(t), 20); } document.addEventListener('DOMContentLoaded', add); setInterval(() => { add(); const r = document.getElementById('onetrust-reject-all-handler'); if (r && r.offsetParent) r.click(); }, 1000); })();", [self jsString:kSignInCSS]];
  WKUserContentController *ucc = [WKUserContentController new];
  // Only on soundcloud.com's own page (the form, in its own frame, lays itself out).
  [ucc addUserScript:[[WKUserScript alloc] initWithSource:js injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
  cfg.userContentController = ucc;
}
- (void)viewDidLoad {
  [super viewDidLoad];
  self.title = @"Sign in to SoundCloud";
  self.view.backgroundColor = [UIColor colorWithRed:18 / 255.0 green:18 / 255.0 blue:18 / 255.0 alpha:1];
  self.web.translatesAutoresizingMaskIntoConstraints = NO;
  [self.view addSubview:self.web];
  [NSLayoutConstraint activateConstraints:@[
    [self.web.topAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.topAnchor],
    [self.web.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],
    [self.web.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
    [self.web.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
  ]];
  _spin = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
  _spin.color = UIColor.lightGrayColor;
  _spin.hidesWhenStopped = YES;
  _spin.translatesAutoresizingMaskIntoConstraints = NO;
  [_spin startAnimating];
  [self.view addSubview:_spin];
  [NSLayoutConstraint activateConstraints:@[
    [_spin.centerXAnchor constraintEqualToAnchor:self.view.centerXAnchor],
    [_spin.centerYAnchor constraintEqualToAnchor:self.view.centerYAnchor],
  ]];
  [self.web addObserver:self forKeyPath:@"loading" options:0 context:nil];
  self.navigationItem.leftBarButtonItem = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemCancel target:self action:@selector(cancel)];
  // A login cookie already there (an expired one) doesn't count: only a new one.
  __weak CTSignInController *w = self;
  [self token:^(NSString *before) {
    CTSignInController *me = w;
    if (!me || me->_done) return;
    me->_before = before ?: @"";
    me->_poll = [NSTimer scheduledTimerWithTimeInterval:1 repeats:YES block:^(NSTimer *t) {
      [w token:^(NSString *now) {
        CTSignInController *s = w;
        if (s && now.length > 10 && ![now isEqualToString:s->_before]) [s finish:YES dismiss:YES];
      }];
    }];
  }];
}
- (void)viewWillAppear:(BOOL)animated {
  [super viewWillAppear:animated];
  self.navigationController.presentationController.delegate = self;
}
- (void)observeValueForKeyPath:(NSString *)keyPath ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
  // The form appears a moment after the page has loaded.
  if (!self.web.loading) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{ [self->_spin stopAnimating]; });
}
- (void)dealloc {
  [_web removeObserver:self forKeyPath:@"loading"];
  [_poll invalidate];
}
- (void)token:(void (^)(NSString *))done {
  [WKWebsiteDataStore.defaultDataStore.httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *all) {
    NSString *v = nil;
    for (NSHTTPCookie *c in all) if ([c.name isEqualToString:@"oauth_token"] && [c.domain hasSuffix:@"soundcloud.com"] && c.value.length > 10) v = c.value;
    dispatch_async(dispatch_get_main_queue(), ^{ done(v); });
  }];
}
- (void)cancel {
  [self finish:NO dismiss:YES];
}
// Swiped down: signed in if a new cookie made it in the meantime.
- (void)presentationControllerDidDismiss:(UIPresentationController *)pc {
  [self token:^(NSString *now) {
    [self finish:now.length > 10 && ![now isEqualToString:self->_before ?: @""] dismiss:NO];
  }];
}
- (void)finish:(BOOL)ok dismiss:(BOOL)dismiss {
  if (_done) return;
  _done = YES;
  [_poll invalidate];
  _poll = nil;
  [self.web stopLoading];
  void (^f)(BOOL) = self.finished;
  self.finished = nil;
  UIViewController *presenter = self.navigationController.presentingViewController;
  if (!dismiss || !presenter) {
    if (f) f(ok);
    return;
  }
  [presenter dismissViewControllerAnimated:YES completion:^{
    if (f) f(ok);
  }];
}
@end

@interface CTWebController ()
@property (nonatomic, strong, readwrite) WKWebView *web;
@property (nonatomic, strong) CTMain *main;
@property (nonatomic, strong) WKContentWorld *world;
@property (nonatomic, strong) UIColor *barTint;
@end

@implementation CTWebController {
  NSString *_bootJS, *_pageJS, *_frameJS;
  NSFileHandle *_video;
  NSString *_videoExt, *_videoName;
  NSTimeInterval _lastCrash;
  UISlider *_seek;
  UIView *_loading;
  UILabel *_loadingText;
  UIStackView *_loadingButtons;
  NSTimer *_loadTimer;
  NSDate *_loadStart;
  NSMutableArray<NSDate *> *_crashes;
  BOOL _ready;
  BOOL _healed;
  BOOL _playing;            // what the page last reported (ct:presence)
  NSTimeInterval _playingAt; // when it last reported playing
  BOOL _interrupted;         // the music stopped for a call, Siri or another app
  NSTimeInterval _interruptedAt;
  NSTimeInterval _lastSkip;
  UIBackgroundTaskIdentifier _resumeTask; // keeps the app awake while the music is carried on
  BOOL _seekTouching;
  NSTimeInterval _seekReleased;
  float _seekTarget;
  CGFloat _barInset;
}

- (NSString *)resource:(NSString *)name {
  NSURL *u = [NSBundle.mainBundle URLForResource:name withExtension:@"js" subdirectory:@"web"];
  return [NSString stringWithContentsOfURL:u encoding:NSUTF8StringEncoding error:nil] ?: @"";
}

- (void)viewDidLoad {
  [super viewDidLoad];
  self.barTint = UIColor.blackColor;
  self.view.backgroundColor = self.barTint;
  _bootJS = [self resource:@"boot"];
  _pageJS = [self resource:@"page"];
  _frameJS = [self resource:@"frame"];
  self.world = [WKContentWorld worldWithName:@"cloudtune"];
  self.main = [[CTMain alloc] initWithController:self];

  WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
  cfg.websiteDataStore = WKWebsiteDataStore.defaultDataStore;
  cfg.allowsInlineMediaPlayback = YES;
  cfg.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
  cfg.allowsAirPlayForMediaPlayback = YES;
  cfg.allowsPictureInPictureMediaPlayback = YES;
  cfg.preferences.javaScriptCanOpenWindowsAutomatically = YES;
  // Next / previous in the Dynamic Island come through the page's Media Session.
  BOOL mediaSession = CTEnableWebFeature(cfg.preferences, @"MediaSessionEnabled");
  // MediaSource is off by default on iPhone (iPad has it). With it, SoundCloud streams through a
  // same-origin blob like on desktop, so Cloudtune's equalizer, crossfade and Automix can process
  // the audio (web/page.js picks it, and falls back to native HLS if it ever fails).
  @try {
    if ([cfg.preferences respondsToSelector:NSSelectorFromString(@"_setMediaSourceEnabled:")]) [cfg.preferences setValue:@YES forKey:@"mediaSourceEnabled"];
  } @catch (NSException *e) {
    NSLog(@"[cloudtune] MediaSource preference unavailable: %@", e);
  }
  cfg.defaultWebpagePreferences.preferredContentMode = WKContentModeMobile;
  CTSchemeHandler *schemes = [[CTSchemeHandler alloc] initWithMain:self.main];
  [cfg setURLSchemeHandler:schemes forURLScheme:@"ctoffline"];
  [cfg setURLSchemeHandler:schemes forURLScheme:@"ctmedia"];
  WKUserContentController *ucc = [WKUserContentController new];
  [ucc addScriptMessageHandlerWithReply:self contentWorld:self.world name:@"ct"];
  [ucc addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"ctPage"];
  cfg.userContentController = ucc;

  self.web = [[WKWebView alloc] initWithFrame:self.view.bounds configuration:cfg];
  self.web.customUserAgent = kUserAgent;
  self.web.navigationDelegate = self;
  self.web.UIDelegate = self;
  self.web.opaque = NO;
  self.web.backgroundColor = UIColor.blackColor;
  self.web.scrollView.backgroundColor = UIColor.blackColor;
  self.web.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
  // iPhone: the interface has its own swipe back; WebKit's would page through SoundCloud's history.
  self.web.allowsBackForwardNavigationGestures = !self.tabs;
  // Debuggable from Safari's Develop menu on a Mac (iOS 16.4+).
  if ([self.web respondsToSelector:@selector(setInspectable:)]) [self.web setValue:@YES forKey:@"inspectable"];
  [self installUserScripts];

  // iPad: pull to refresh. iPhone: pulling the page down (or dragging Now Playing down) must never
  // reload everything and stop the music; the interface scrolls by itself.
  if (self.tabs) {
    self.web.scrollView.bounces = NO;
  } else {
    UIRefreshControl *refresh = [UIRefreshControl new];
    refresh.tintColor = UIColor.lightGrayColor;
    [refresh addTarget:self action:@selector(pullToRefresh:) forControlEvents:UIControlEventValueChanged];
    self.web.scrollView.refreshControl = refresh;
  }

  self.web.translatesAutoresizingMaskIntoConstraints = NO;
  [self.view addSubview:self.web];
  UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
  [NSLayoutConstraint activateConstraints:@[
    // iPhone: edge to edge, the page draws under the status bar (it keeps its content below it).
    [self.web.topAnchor constraintEqualToAnchor:self.tabs ? self.view.topAnchor : safe.topAnchor],
    // With the tab bar, the page runs underneath it (the bar is translucent glass); the page is told
    // how tall it is so the mini player sits right above it.
    [self.web.bottomAnchor constraintEqualToAnchor:self.tabs ? self.view.bottomAnchor : safe.bottomAnchor],
    [self.web.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
    [self.web.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
  ]];
  [self buildLoadingView];
  [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(memoryWarning) name:UIApplicationDidReceiveMemoryWarningNotification object:nil];
  // A call, Siri or sound from another app stops the music, and WebKit leaves the song paused even
  // once the other sound is over. Cloudtune notices and starts it again where it stopped.
  [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(audioInterruption:) name:AVAudioSessionInterruptionNotification object:AVAudioSession.sharedInstance];
  [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(appBecameActive) name:UIApplicationDidBecomeActiveNotification object:nil];
  [self.main log:[NSString stringWithFormat:@"app launched, build %@", [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleVersion"]]];
  [self.main log:mediaSession ? @"media session switched on" : @"media session switch not found (left as iOS has it)"];
  [self installRemoteSkip];
  [self installBlocker:^{ [self loadURL:kHome]; }];
}

#pragma mark - Loading and recovery

// SoundCloud loads a cookie-consent system (OneTrust, ~17 requests) that the app never shows and
// doesn't need to play music; iOS's content blocker skips it. If the rules can't be compiled for
// any reason, the page loads normally.
- (void)installBlocker:(void (^)(void))then {
  NSString *rules = @"["
    "{\"trigger\":{\"url-filter\":\"^https?://[^/]*cookielaw\\\\.org\"},\"action\":{\"type\":\"block\"}},"
    "{\"trigger\":{\"url-filter\":\"^https?://[^/]*onetrust\\\\.com\"},\"action\":{\"type\":\"block\"}},"
    "{\"trigger\":{\"url-filter\":\"^https?://[^/]*prodregistryv2\\\\.org\"},\"action\":{\"type\":\"block\"}}"
    "]";
  __block BOOL done = NO;
  void (^finish)(void) = ^{
    if (done) return;
    done = YES;
    then();
  };
  // Never hold up the first load for long.
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), finish);
  [WKContentRuleListStore.defaultStore compileContentRuleListForIdentifier:@"cloudtune-block-v1" encodedContentRuleList:rules completionHandler:^(WKContentRuleList *list, NSError *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (list) [self.web.configuration.userContentController addContentRuleList:list];
      [self.main log:list ? @"content blocker on" : [@"content blocker unavailable: " stringByAppendingString:error.localizedDescription ?: @"?"]];
      finish();
    });
  }];
}

// SoundCloud's page loads with a 25 s limit (the default is a minute); the launch screen stays until
// Cloudtune has started in the page, and offers Retry / Downloads if that takes too long.
- (void)loadURL:(NSString *)url {
  NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:url]];
  if ([url hasPrefix:@"http"]) req.timeoutInterval = 25;
  [self showLoading];
  [self.web loadRequest:req];
}

- (void)buildLoadingView {
  _loading = [[UIView alloc] initWithFrame:self.view.bounds];
  _loading.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  _loading.backgroundColor = UIColor.blackColor;
  UIImageView *icon = [[UIImageView alloc] initWithImage:[UIImage imageNamed:@"AppIcon60x60"]];
  icon.layer.cornerRadius = 22;
  icon.layer.cornerCurve = kCACornerCurveContinuous;
  icon.clipsToBounds = YES;
  [icon.widthAnchor constraintEqualToConstant:96].active = YES;
  [icon.heightAnchor constraintEqualToConstant:96].active = YES;
  UIActivityIndicatorView *spin = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
  spin.color = UIColor.lightGrayColor;
  [spin startAnimating];
  _loadingText = [UILabel new];
  _loadingText.textColor = [UIColor colorWithWhite:1 alpha:.6];
  _loadingText.font = [UIFont systemFontOfSize:15 weight:UIFontWeightMedium];
  _loadingText.textAlignment = NSTextAlignmentCenter;
  _loadingText.numberOfLines = 0;
  UIButton *retry = [self loadingButton:@"Retry" filled:YES action:@selector(retryLoad)];
  UIButton *offline = [self loadingButton:@"Open Downloads" filled:NO action:@selector(openDownloads)];
  _loadingButtons = [[UIStackView alloc] initWithArrangedSubviews:@[ retry, offline ]];
  _loadingButtons.axis = UILayoutConstraintAxisVertical;
  _loadingButtons.spacing = 10;
  _loadingButtons.hidden = YES;
  UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[ icon, spin, _loadingText, _loadingButtons ]];
  stack.axis = UILayoutConstraintAxisVertical;
  stack.alignment = UIStackViewAlignmentCenter;
  stack.spacing = 22;
  stack.translatesAutoresizingMaskIntoConstraints = NO;
  [_loading addSubview:stack];
  [NSLayoutConstraint activateConstraints:@[
    [stack.centerXAnchor constraintEqualToAnchor:_loading.centerXAnchor],
    [stack.centerYAnchor constraintEqualToAnchor:_loading.centerYAnchor constant:-30],
    [stack.widthAnchor constraintLessThanOrEqualToAnchor:_loading.widthAnchor constant:-64],
    [retry.widthAnchor constraintEqualToConstant:240],
    [offline.widthAnchor constraintEqualToConstant:240],
  ]];
  [self.view addSubview:_loading];
}

- (UIButton *)loadingButton:(NSString *)title filled:(BOOL)filled action:(SEL)action {
  UIButton *b = [UIButton buttonWithType:UIButtonTypeSystem];
  [b setTitle:title forState:UIControlStateNormal];
  b.titleLabel.font = [UIFont systemFontOfSize:17 weight:UIFontWeightSemibold];
  [b setTitleColor:filled ? UIColor.blackColor : UIColor.whiteColor forState:UIControlStateNormal];
  b.backgroundColor = filled ? UIColor.whiteColor : [UIColor colorWithWhite:1 alpha:.12];
  b.layer.cornerRadius = 25;
  [b.heightAnchor constraintEqualToConstant:50].active = YES;
  [b addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
  return b;
}

- (void)showLoading {
  _ready = NO;
  _loadStart = NSDate.date;
  _loadingText.text = @"";
  _loadingButtons.hidden = YES;
  _loading.hidden = NO;
  _loading.alpha = 1;
  [self.view bringSubviewToFront:_loading];
  [_loadTimer invalidate];
  _loadTimer = [NSTimer scheduledTimerWithTimeInterval:8 repeats:NO block:^(NSTimer *t) {
    if (self->_ready) return;
    self->_loadingText.text = @"Loading SoundCloud…";
    self->_loadTimer = [NSTimer scheduledTimerWithTimeInterval:12 repeats:NO block:^(NSTimer *t2) {
      if (self->_ready) return;
      [self.main log:@"still not loaded after 20 s, offering retry"];
      self->_loadingText.text = @"SoundCloud is taking longer than usual.";
      self->_loadingButtons.hidden = NO;
    }];
  }];
}

- (void)hideLoading {
  if (_ready) return;
  _ready = YES;
  [_loadTimer invalidate];
  [self.main log:[NSString stringWithFormat:@"ready after %.1f s: %@", -[_loadStart timeIntervalSinceNow], self.web.URL.absoluteString ?: @""]];
  // The page has started: make sure it's drawn (see refreshHost) before the launch screen fades.
  [self.tabs refreshHost];
  [self checkInterfaceSoon];
  [UIView animateWithDuration:.3 animations:^{ self->_loading.alpha = 0; } completion:^(BOOL f) {
    if (self->_ready) self->_loading.hidden = YES;
  }];
}

// A moment after SoundCloud's page starts, the phone interface must be on screen. If it isn't (the
// black screen), the page is loaded again behind the launch screen, once per app launch.
- (void)checkInterfaceSoon {
  if (_healed || !self.tabs) return;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    if (self->_healed || ![self.web.URL.host.lowercaseString hasSuffix:@"soundcloud.com"]) return;
    NSString *js = @"const d = document.documentElement, m = document.getElementById('ctm');\n"
      "return !!(d && d.classList.contains('ctm-on') && m && getComputedStyle(m).display !== 'none' && m.getBoundingClientRect().width > 0);";
    [self.web callAsyncJavaScript:js arguments:nil inFrame:nil inContentWorld:self.world completionHandler:^(id ok, NSError *err) {
      if (self->_healed) return;
      if ([ok isKindOfClass:NSNumber.class] && [ok boolValue]) return;
      self->_healed = YES;
      [self.main log:[NSString stringWithFormat:@"interface not on screen after start (%@), reloading once", err ? err.localizedDescription : @"not shown"]];
      [self loadURL:self.web.URL.absoluteString ?: kHome];
    }];
  });
}

- (void)retryLoad {
  [self.main log:@"retry tapped"];
  [self loadURL:kHome];
}

- (void)openDownloads {
  [self.main log:@"open downloads tapped"];
  [self loadOffline:NO];
}

- (void)memoryWarning {
  [self.main log:@"memory warning"];
}

// The scripts are re-installed before the offline page loads, so it starts with current settings
// (Electron's sendSync("ct:settings-load")).
- (void)installUserScripts {
  WKUserContentController *ucc = self.web.configuration.userContentController;
  [ucc removeAllUserScripts];
  NSData *json = [NSJSONSerialization dataWithJSONObject:[self.main settingsJSON] options:NSJSONWritingFragmentsAllowed error:nil];
  NSString *settings = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : @"\"\"";
  // On an iPhone the page is told so up front: its own check (the page's width) can still read the
  // desktop width at the very start, which left the phone interface off and the screen black.
  BOOL phone = UIDevice.currentDevice.userInterfaceIdiom == UIUserInterfaceIdiomPhone;
  NSString *boot = [NSString stringWithFormat:@"window.__ctSettingsJSON = %@;\nwindow.__ctForceMobile = %@;\n%@", settings, phone ? @"true" : @"false", _bootJS];
  [ucc addUserScript:[[WKUserScript alloc] initWithSource:_pageJS injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES inContentWorld:WKContentWorld.pageWorld]];
  [ucc addUserScript:[[WKUserScript alloc] initWithSource:boot injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES inContentWorld:self.world]];
  [ucc addUserScript:[[WKUserScript alloc] initWithSource:_frameJS injectionTime:WKUserScriptInjectionTimeAtDocumentEnd forMainFrameOnly:NO inContentWorld:self.world]];
}

- (UIStatusBarStyle)preferredStatusBarStyle {
  CGFloat w = 0;
  [self.barTint getWhite:&w alpha:NULL];
  return w > .6 ? UIStatusBarStyleDarkContent : UIStatusBarStyleLightContent;
}

- (void)setBarColor:(NSString *)cssColor {
  UIColor *c = CTParseColor(cssColor);
  if (!c) return;
  _barTint = c;
  [UIView animateWithDuration:.2 animations:^{ self.view.backgroundColor = c; }];
  [self setNeedsStatusBarAppearanceUpdate];
}

- (void)pullToRefresh:(UIRefreshControl *)rc {
  [self.web reload];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{ [rc endRefreshing]; });
}

#pragma mark - Main process -> page

- (void)emit:(NSString *)channel data:(id)data {
  if (![channel isKindOfClass:NSString.class]) return;
  [self.web callAsyncJavaScript:@"window.__ctEmit && window.__ctEmit(ch, data)" arguments:@{ @"ch": channel, @"data": data ?: NSNull.null } inFrame:nil inContentWorld:self.world completionHandler:nil];
}

- (void)navigate:(NSString *)kind {
  if ([kind isEqualToString:@"online"]) {
    // From the offline library: the downloaded song playing there carries on in SoundCloud's page.
    if ([self.web.URL.scheme isEqualToString:@"ctoffline"]) {
      [self.web callAsyncJavaScript:@"return window.__ctNowLocal ? window.__ctNowLocal() : null" arguments:nil inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id r, NSError *e) {
        NSString *url = kHome;
        if ([r isKindOfClass:NSDictionary.class] && [r[@"id"] isKindOfClass:NSString.class]) {
          NSString *sid = [r[@"id"] stringByAddingPercentEncodingWithAllowedCharacters:NSCharacterSet.alphanumericCharacterSet];
          url = [NSString stringWithFormat:@"%@#ct-resume=%@:%ld", kHome, sid, (long)[r[@"t"] integerValue]];
        }
        [self loadURL:url];
      }];
      return;
    }
    [self loadURL:kHome];
  }
  else if ([kind isEqualToString:@"offline"]) [self loadOffline:NO];
  else if ([kind isEqualToString:@"reload"]) [self.web reload];
  else if ([kind isEqualToString:@"settings"]) [self installUserScripts];
}

- (void)loadOffline:(BOOL)noConnection {
  [self installUserScripts];
  NSString *u = noConnection ? [kOffline stringByAppendingString:@"?reason=offline"] : kOffline;
  [self loadURL:u];
}

#pragma mark - Skip buttons

// Next / previous from the Dynamic Island, Lock Screen, Control Center and headphones. They can arrive
// through the page (its Media Session) and through iOS's own remote commands; whichever comes first
// skips, and the same press arriving the other way is ignored.
- (void)installRemoteSkip {
  MPRemoteCommandCenter *rc = MPRemoteCommandCenter.sharedCommandCenter;
  __weak CTWebController *weak = self;
  [rc.nextTrackCommand addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *e) {
    [weak remoteSkip:@"next" from:@"iOS"];
    return MPRemoteCommandHandlerStatusSuccess;
  }];
  [rc.previousTrackCommand addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *e) {
    [weak remoteSkip:@"prev" from:@"iOS"];
    return MPRemoteCommandHandlerStatusSuccess;
  }];
  rc.nextTrackCommand.enabled = YES;
  rc.previousTrackCommand.enabled = YES;
  // ±10 s buttons would take the place of next / previous.
  rc.skipForwardCommand.enabled = NO;
  rc.skipBackwardCommand.enabled = NO;
}

- (void)remoteSkip:(NSString *)c from:(NSString *)source {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSTimeInterval now = NSDate.date.timeIntervalSince1970;
    if (now - self->_lastSkip < 0.6) {
      [self.main log:[NSString stringWithFormat:@"skip %@ from %@: same press, ignored", c, source]];
      return;
    }
    self->_lastSkip = now;
    [self.main log:[NSString stringWithFormat:@"skip %@ from %@", c, source]];
    [self emit:@"ct:cmd" data:c];
  });
}

#pragma mark - Interrupted music

// iOS stops the song for a call, Siri or another app's sound. WebKit never starts it again by
// itself, so the app says when the interruption began and ended and the page carries on from the
// same second (preload.js) — unless you paused it yourself while it was away.
- (void)audioInterruption:(NSNotification *)note {
  NSDictionary *info = note.userInfo;
  dispatch_async(dispatch_get_main_queue(), ^{
    NSUInteger type = [info[AVAudioSessionInterruptionTypeKey] unsignedIntegerValue];
    if (type == AVAudioSessionInterruptionTypeBegan) {
      // The page's own report can arrive just after WebKit has paused the song, so a song that was
      // playing a moment ago still counts as playing.
      BOOL was = self->_playing || NSDate.date.timeIntervalSince1970 - self->_playingAt < 4;
      self->_interrupted = was;
      if (was) self->_interruptedAt = NSDate.date.timeIntervalSince1970;
      [self.main log:was ? @"audio interrupted while playing" : @"audio interrupted (nothing was playing)"];
      [self emit:@"ct:audio-interrupt" data:@{ @"state": @"began", @"playing": @(was) }];
      return;
    }
    if (type != AVAudioSessionInterruptionTypeEnded) return;
    BOOL hint = ([info[AVAudioSessionInterruptionOptionKey] unsignedIntegerValue] & AVAudioSessionInterruptionOptionShouldResume) != 0;
    [self.main log:hint ? @"audio interruption over" : @"audio interruption over (no resume hint)"];
    [self holdAwake];
    [self resumeAudio:0];
  });
}

// Waits until the sound is really Cloudtune's again before the song carries on: right after an
// interruption the other app is often still playing (and iOS doesn't always say when it stops), so
// this keeps looking for a while. Music never starts on top of another app this way: it waits for
// that app to go quiet.
- (void)resumeAudio:(NSInteger)attempt {
  if (!_interrupted) return [self releaseAwake];
  [NSObject cancelPreviousPerformRequestsWithTarget:self];
  AVAudioSession *session = AVAudioSession.sharedInstance;
  NSError *err = nil;
  // Never grab the sound while another app still plays (that would stop it).
  BOOL other = session.isOtherAudioPlaying;
  BOOL active = !other && [session setActive:YES error:&err];
  if (active) {
    _interrupted = NO;
    [self.main log:@"the sound is ours again: carrying on"];
    [self emit:@"ct:audio-interrupt" data:@{ @"state": @"ended", @"since": @((long long)(_interruptedAt * 1000)) }];
    // Awake a little longer so the page can start the song; once it plays, iOS keeps the app running.
    [self performSelector:@selector(releaseAwake) withObject:nil afterDelay:15];
    return;
  }
  // Still someone else's: try again for a minute and a half. The interruption is remembered even
  // after that, so coming back to the app (or iOS saying the interruption is over) tries again.
  if (attempt == 0) [self.main log:other ? @"another app is still playing: waiting" : [@"audio session busy: " stringByAppendingString:err.localizedDescription ?: @"?"]];
  if (attempt < 30) [self performSelector:@selector(resumeAudioAttempt:) withObject:@(attempt + 1) afterDelay:3];
  else {
    [self.main log:@"still not our sound: leaving the song paused"];
    [self releaseAwake];
  }
}

// In the background iOS freezes the app (and the page) seconds after the music stops, so nothing
// could carry the song on. While it waits for the sound, the app asks iOS for time to finish.
- (void)holdAwake {
  [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(releaseAwake) object:nil];
  if (_resumeTask != UIBackgroundTaskInvalid && _resumeTask != 0) return;
  _resumeTask = [UIApplication.sharedApplication beginBackgroundTaskWithName:@"resume-music" expirationHandler:^{
    // Out of time: the interruption is still remembered, so opening the app carries on.
    [self releaseAwake];
  }];
}

- (void)releaseAwake {
  [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(releaseAwake) object:nil];
  if (_resumeTask == UIBackgroundTaskInvalid || _resumeTask == 0) return;
  UIBackgroundTaskIdentifier t = _resumeTask;
  _resumeTask = UIBackgroundTaskInvalid;
  [UIApplication.sharedApplication endBackgroundTask:t];
}

- (void)resumeAudioAttempt:(NSNumber *)n {
  [self resumeAudio:n.integerValue];
}

// Back in Cloudtune after something else played, without an "interruption over" from iOS: the music
// carries on as soon as the sound is ours again.
- (void)appBecameActive {
  if (_interrupted) [self resumeAudio:0];
}

#pragma mark - Page -> app

- (void)userContentController:(WKUserContentController *)ucc didReceiveScriptMessage:(WKScriptMessage *)msg replyHandler:(void (^)(id, NSString *))reply {
  NSDictionary *b = [msg.body isKindOfClass:NSDictionary.class] ? msg.body : @{};
  NSString *t = [b[@"t"] isKindOfClass:NSString.class] ? b[@"t"] : @"";
  NSArray *args = [b[@"args"] isKindOfClass:NSArray.class] ? b[@"args"] : @[];

  if ([msg.name isEqualToString:@"ct"]) {
    if ([t isEqualToString:@"invoke"]) return [self.main invoke:b[@"ch"] args:args reply:reply];
    if ([t isEqualToString:@"send"]) {
      if ([b[@"ch"] isEqualToString:@"ct:presence"]) {
        NSDictionary *p = [args.firstObject isKindOfClass:NSDictionary.class] ? args.firstObject : nil;
        _playing = [p[@"playing"] boolValue];
        if (_playing) {
          _playingAt = NSDate.date.timeIntervalSince1970;
          // A song started or changed: the page tells iOS about the skip buttons again (page.js).
          [self.web callAsyncJavaScript:@"window.__ctWireSkip && window.__ctWireSkip()" arguments:nil inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
          // Music is playing again, so there is nothing left to carry on.
          _interrupted = NO;
        }
      }
      [self.main send:b[@"ch"] args:args];
      return reply(nil, nil);
    }
    if ([t isEqualToString:@"page"]) {
      NSString *code = [b[@"code"] isKindOfClass:NSString.class] ? b[@"code"] : @"";
      NSString *body = @"const r = await (0, eval)(code);\ntry { return r === undefined ? null : JSON.parse(JSON.stringify(r) ?? 'null'); } catch (e) { return null; }";
      return [msg.webView callAsyncJavaScript:body arguments:@{ @"code": code } inFrame:msg.frameInfo inContentWorld:WKContentWorld.pageWorld completionHandler:^(id r, NSError *e) {
        reply(e ? nil : r, e ? (e.userInfo[@"WKJavaScriptExceptionMessage"] ?: e.localizedDescription) : nil);
      }];
    }
    if ([t isEqualToString:@"frame"]) return reply(@{ @"vars": self.main.frameVars ?: @"", @"still": @(self.main.frameStill) }, nil);
    if ([t isEqualToString:@"video"]) return [self video:b reply:reply];
    if ([t isEqualToString:@"ready"]) {
      if ([b[@"info"] isKindOfClass:NSString.class]) [self.main log:b[@"info"]];
      [self hideLoading];
      return reply(@{ @"safeMode": @(self.safeMode) }, nil);
    }
    if ([t isEqualToString:@"log"]) {
      if ([b[@"text"] isKindOfClass:NSString.class]) [self.main log:[NSString stringWithFormat:@"%@ (view %.0fx%.0f, web %.0fx%.0f)", b[@"text"], self.view.bounds.size.width, self.view.bounds.size.height, self.web.frame.size.width, self.web.frame.size.height]];
      return reply(nil, nil);
    }
    if ([t isEqualToString:@"signin"]) {
      [self showSignIn];
      return reply(nil, nil);
    }
    // Wrapped opening: Cloudtune takes the sound, so music from other apps stops like it does when a
    // song starts here.
    if ([t isEqualToString:@"take-audio"]) {
      NSError *err = nil;
      BOOL ok = [AVAudioSession.sharedInstance setActive:YES error:&err];
      [self.main log:ok ? @"Wrapped: took the sound (other apps' music stops)" : [@"Wrapped: couldn't take the sound: " stringByAppendingString:err.localizedDescription ?: @"?"]];
      return reply(nil, nil);
    }
    if ([t isEqualToString:@"haptic"]) {
      [self haptic:[b[@"style"] isKindOfClass:NSString.class] ? b[@"style"] : @"light"];
      return reply(nil, nil);
    }
    if ([t isEqualToString:@"tabs-inset"]) return reply([self tabInsets], nil);
    if ([t isEqualToString:@"tab"]) {
      if ([b[@"id"] isKindOfClass:NSString.class]) [self.tabs selectTab:b[@"id"]];
      return reply(nil, nil);
    }
    if ([t isEqualToString:@"tabbar"]) {
      [self.tabs setBarHidden:[b[@"hidden"] boolValue]];
      return reply(nil, nil);
    }
    if ([t isEqualToString:@"slider"]) {
      [self syncSeekSlider:b];
      return reply(nil, nil);
    }
    return reply(nil, @"unknown message");
  }

  // ctPage: the page's own world, so only a few things are accepted from it.
  if ([t isEqualToString:@"client-id"]) {
    if (msg.frameInfo.isMainFrame && [msg.frameInfo.securityOrigin.host isEqualToString:@"soundcloud.com"]) [self.main setClientId:b[@"id"]];
    return reply(nil, nil);
  }
  // Next / previous from the Dynamic Island, Lock Screen or headphones (page.js).
  if ([t isEqualToString:@"media-cmd"]) {
    NSString *c = [b[@"c"] isKindOfClass:NSString.class] ? b[@"c"] : @"";
    if (msg.frameInfo.isMainFrame && [msg.frameInfo.securityOrigin.host isEqualToString:@"soundcloud.com"] && [@[ @"next", @"prev" ] containsObject:c]) [self remoteSkip:c from:@"the page"];
    return reply(nil, nil);
  }
  if ([t isEqualToString:@"media-info"]) {
    if (msg.frameInfo.isMainFrame) [self.main log:[b[@"playing"] boolValue] ? @"song playing: skip buttons wired again for iOS" : [b[@"has"] boolValue] ? @"page has a media session: skip buttons wired" : @"page has no media session"];
    return reply(nil, nil);
  }
  if ([t isEqualToString:@"action-blocked"]) {
    NSString *url = [b[@"url"] isKindOfClass:NSString.class] ? b[@"url"] : @"";
    NSString *kind = [url containsString:@"repost"] ? @"repost" : [url containsString:@"following"] ? @"follow" : @"like";
    if ([msg.frameInfo.securityOrigin.host isEqualToString:@"soundcloud.com"]) [self emit:@"ct:action-blocked" data:@{ @"kind": kind, @"status": b[@"status"] ?: @0 }];
    return reply(nil, nil);
  }
  if ([t isEqualToString:@"invoke"] && [msg.frameInfo.securityOrigin.protocol isEqualToString:@"ctoffline"] && [@[ @"ct:dl-list", @"ct:dl-remove", @"ct:open-online" ] containsObject:b[@"ch"] ?: @""]) {
    return [self.main invoke:b[@"ch"] args:args reply:reply];
  }
  reply(nil, @"not allowed");
}

// A background video picked in Settings, copied in chunks (shim.js saveVideo).
- (void)video:(NSDictionary *)b reply:(void (^)(id, NSString *))reply {
  NSString *op = b[@"op"];
  NSURL *part = [self.main fileURL:@"custom-background-video.part"];
  NSArray *exts = @[ @".mp4", @".m4v", @".webm", @".mov" ];
  if ([op isEqualToString:@"begin"]) {
    [_video closeFile];
    _video = nil;
    NSString *ext = [b[@"ext"] isKindOfClass:NSString.class] ? [b[@"ext"] lowercaseString] : @"";
    if (![exts containsObject:ext]) return reply(@{ @"error": @"type" }, nil);
    if ([b[@"size"] doubleValue] > 2.0 * 1024 * 1024 * 1024) return reply(@{ @"error": @"size" }, nil);
    [NSFileManager.defaultManager removeItemAtURL:part error:nil];
    [NSFileManager.defaultManager createFileAtPath:part.path contents:nil attributes:nil];
    _video = [NSFileHandle fileHandleForWritingToURL:part error:nil];
    if (!_video) return reply(@{ @"error": @"copy" }, nil);
    _videoExt = ext;
    _videoName = [b[@"name"] isKindOfClass:NSString.class] ? b[@"name"] : [@"video" stringByAppendingString:ext];
    return reply(@{ @"ok": @YES }, nil);
  }
  if ([op isEqualToString:@"chunk"]) {
    NSData *d = [b[@"data"] isKindOfClass:NSString.class] ? [[NSData alloc] initWithBase64EncodedString:b[@"data"] options:0] : nil;
    if (!_video || !d) return reply(@NO, nil);
    @try {
      [_video writeData:d];
    } @catch (NSException *e) {
      return reply(@NO, nil);
    }
    return reply(@YES, nil);
  }
  [_video closeFile];
  _video = nil;
  if ([op isEqualToString:@"end"] && _videoExt) {
    for (NSString *e in exts) [NSFileManager.defaultManager removeItemAtURL:[self.main fileURL:[@"custom-background-video" stringByAppendingString:e]] error:nil];
    BOOL ok = [NSFileManager.defaultManager moveItemAtURL:part toURL:[self.main fileURL:[@"custom-background-video" stringByAppendingString:_videoExt]] error:nil];
    _videoExt = nil;
    return reply(ok ? @{ @"ok": @YES, @"name": _videoName ?: @"video", @"v": @((long long)(NSDate.date.timeIntervalSince1970 * 1000)) } : @{ @"error": @"copy" }, nil);
  }
  [NSFileManager.defaultManager removeItemAtURL:part error:nil];
  reply(@{ @"error": @"copy" }, nil);
}

#pragma mark - Sign in

- (void)showSignIn {
  if ([[self topController] isKindOfClass:UINavigationController.class] && [((UINavigationController *)[self topController]).viewControllers.firstObject isKindOfClass:CTSignInController.class]) return;
  [self.main log:@"sign-in sheet opened"];
  WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
  cfg.websiteDataStore = WKWebsiteDataStore.defaultDataStore;
  cfg.preferences.javaScriptCanOpenWindowsAutomatically = YES;
  [CTSignInController setUp:cfg];
  WKWebView *w = [[WKWebView alloc] initWithFrame:CGRectZero configuration:cfg];
  w.customUserAgent = kUserAgent;
  w.UIDelegate = self;          // Google/Apple/Facebook open as popups over the sheet
  w.navigationDelegate = self;  // (any page is allowed in it; only the main view is restricted)
  w.backgroundColor = UIColor.clearColor;
  w.opaque = NO;
  w.scrollView.backgroundColor = UIColor.clearColor;
  CTSignInController *sc = [CTSignInController new];
  sc.web = w;
  __weak CTWebController *me = self;
  sc.finished = ^(BOOL ok) {
    CTWebController *s = me;
    if (!s) return;
    [s.main log:ok ? @"signed in" : @"sign-in cancelled"];
    if (ok) {
      [s haptic:@"success"];
      [s loadURL:kHome];
    }
  };
  UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:sc];
  nav.modalPresentationStyle = UIModalPresentationPageSheet;
  [[self topController] presentViewController:nav animated:YES completion:nil];
  [w loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"https://soundcloud.com/signin"]]];
}

#pragma mark - Haptics

// The page asks for the system's haptics on taps (play, like, tabs...) and slider steps.
- (void)haptic:(NSString *)style {
  static UIImpactFeedbackGenerator *light, *medium;
  static UISelectionFeedbackGenerator *selection;
  static UINotificationFeedbackGenerator *notify;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    light = [[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleLight];
    medium = [[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleMedium];
    selection = [UISelectionFeedbackGenerator new];
    notify = [UINotificationFeedbackGenerator new];
  });
  if ([style isEqualToString:@"selection"]) [selection selectionChanged];
  else if ([style isEqualToString:@"medium"]) [medium impactOccurred];
  else if ([style isEqualToString:@"success"]) [notify notificationOccurred:UINotificationFeedbackTypeSuccess];
  else [light impactOccurred];
}

#pragma mark - Native tab bar

// How much of the page the tab bar covers, and the home indicator area under it, in points.
- (NSDictionary *)tabInsets {
  if (!self.tabs) return @{ @"tabs": @0, @"bottom": @0, @"top": @0 };
  CGFloat bar = self.view.safeAreaInsets.bottom, home = self.view.window.safeAreaInsets.bottom, tabs = MAX(bar, home);
  // While Now Playing hides the bar the inset shrinks; the mini player keeps its place above where
  // the bar comes back.
  UITabBar *tb = self.tabs.tabBar;
  if (tb && !tb.hidden && tb.alpha > .5 && tb.window) {
    CGRect r = [tb convertRect:tb.bounds toView:self.view];
    CGFloat fromBar = self.view.bounds.size.height - CGRectGetMinY(r);
    if (fromBar > 0 && fromBar < self.view.bounds.size.height / 3) tabs = MAX(tabs, fromBar);
  }
  _barInset = MAX(_barInset, tabs);
  tabs = _barInset;
  // The status bar / Dynamic Island area the page draws under (WebKit reports it to the page as 0).
  CGFloat top = MAX(self.view.safeAreaInsets.top, self.view.window.safeAreaInsets.top);
  return @{ @"tabs": @(tabs), @"bottom": @(home), @"top": @(top) };
}

- (void)pushInsets {
  [self viewSafeAreaInsetsDidChange];
}

- (void)viewSafeAreaInsetsDidChange {
  [super viewSafeAreaInsetsDidChange];
  if (!self.tabs || !self.web) return;
  NSDictionary *i = [self tabInsets];
  [self.web callAsyncJavaScript:@"window.__ctNativeInset && window.__ctNativeInset(tabs, bottom, top)" arguments:i inFrame:nil inContentWorld:self.world completionHandler:nil];
}

- (void)tabTapped:(NSString *)tabId {
  if ([tabId isEqualToString:@"search"]) {
    CTAllowKeyboardFromTabs();
    CTFocusAllowedUntil = NSDate.date.timeIntervalSince1970 + 1.5;
  }
  [self.web callAsyncJavaScript:@"window.__ctNativeTab && window.__ctNativeTab(id)" arguments:@{ @"id": tabId ?: @"" } inFrame:nil inContentWorld:self.world completionHandler:nil];
}

#pragma mark - Native seek slider

// Now Playing's seek bar is a real UISlider (with the system's Liquid Glass look on iOS 26), placed
// over Cloudtune's own bar. web/mobile.js sends where the bar is and the progress; dragging scrubs
// and releasing seeks, both reported back to the page.
- (void)syncSeekSlider:(NSDictionary *)b {
  if (![b[@"show"] boolValue]) {
    if (_seek && !_seekTouching) [UIView animateWithDuration:.15 animations:^{ self->_seek.alpha = 0; }];
    return;
  }
  if (!_seek) {
    _seek = [[UISlider alloc] initWithFrame:CGRectZero];
    _seek.alpha = 0;
    _seek.minimumValue = 0;
    _seek.maximumValue = 1;
    _seek.continuous = YES;
    _seek.maximumTrackTintColor = [UIColor colorWithWhite:1 alpha:.25];
    [_seek addTarget:self action:@selector(seekTouchDown) forControlEvents:UIControlEventTouchDown];
    [_seek addTarget:self action:@selector(seekChanged) forControlEvents:UIControlEventValueChanged];
    [_seek addTarget:self action:@selector(seekTouchUp) forControlEvents:UIControlEventTouchUpInside | UIControlEventTouchUpOutside | UIControlEventTouchCancel];
    [self.web addSubview:_seek];
  }
  NSDictionary *r = [b[@"rect"] isKindOfClass:NSDictionary.class] ? b[@"rect"] : @{};
  CGFloat x = [r[@"x"] doubleValue], y = [r[@"y"] doubleValue], w = [r[@"w"] doubleValue], h = [r[@"h"] doubleValue];
  CGFloat sh = MAX(34, _seek.intrinsicContentSize.height);
  if (!_seekTouching) _seek.frame = CGRectMake(x, y + h / 2 - sh / 2, w, sh);
  UIColor *tint = CTParseColor([b[@"color"] isKindOfClass:NSString.class] ? b[@"color"] : @"");
  _seek.minimumTrackTintColor = tint ?: UIColor.whiteColor;
  _seek.enabled = [b[@"enabled"] boolValue];
  // Don't jump back while the finger is down, or after release until playback has reached the new
  // place (a far seek takes a moment to buffer).
  float v = [b[@"value"] floatValue];
  NSTimeInterval since = NSDate.date.timeIntervalSince1970 - _seekReleased;
  if (!_seekTouching && (since > 4 || (since > .3 && fabsf(v - _seekTarget) < .015))) [_seek setValue:v animated:NO];
  if (_seek.alpha < 1) [UIView animateWithDuration:.2 animations:^{ self->_seek.alpha = 1; }];
}

- (void)seekTouchDown {
  _seekTouching = YES;
  [self seekReport:@"scrub"];
}

- (void)seekChanged {
  if (_seekTouching) [self seekReport:@"scrub"];
}

- (void)seekTouchUp {
  _seekTouching = NO;
  _seekReleased = NSDate.date.timeIntervalSince1970;
  _seekTarget = _seek.value;
  [self seekReport:@"seek"];
}

- (void)seekReport:(NSString *)kind {
  [self.web callAsyncJavaScript:@"window.__ctNativeSlider && window.__ctNativeSlider(kind, value)" arguments:@{ @"kind": kind, @"value": @(_seek.value) } inFrame:nil inContentWorld:self.world completionHandler:nil];
}

#pragma mark - Navigation

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
  NSURL *u = action.request.URL;
  NSString *scheme = u.scheme.lowercaseString ?: @"";
  if ([@[ @"ctoffline", @"ctmedia", @"about", @"blob", @"data", @"javascript" ] containsObject:scheme]) return decide(WKNavigationActionPolicyAllow);
  if (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"]) {
    if (action.navigationType == WKNavigationTypeLinkActivated || action.targetFrame.isMainFrame) [UIApplication.sharedApplication openURL:u options:@{} completionHandler:nil];
    return decide(WKNavigationActionPolicyCancel);
  }
  // Popups and iframes go where they need to (sign-in, captchas, embeds).
  if (webView != self.web || !action.targetFrame.isMainFrame) return decide(WKNavigationActionPolicyAllow);
  if (CTHostIn(u.host, NavHosts())) return decide(WKNavigationActionPolicyAllow);
  [UIApplication.sharedApplication openURL:u options:@{} completionHandler:nil];
  decide(WKNavigationActionPolicyCancel);
}

// No connection: show the offline library instead of an error.
- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
  [webView.scrollView.refreshControl endRefreshing];
  if (webView == self.web) [self.main log:[NSString stringWithFormat:@"load failed after %.1f s: %@ %ld %@", -[_loadStart timeIntervalSinceNow], error.domain, (long)error.code, error.localizedDescription]];
  if (webView == self.web && error.code != NSURLErrorCancelled) {
    _loadingText.text = @"Couldn't reach SoundCloud.";
    _loadingButtons.hidden = NO;
  }
  if (webView != self.web || ![error.domain isEqualToString:NSURLErrorDomain]) return;
  NSArray *offlineCodes = @[ @(NSURLErrorNotConnectedToInternet), @(NSURLErrorTimedOut), @(NSURLErrorCannotFindHost), @(NSURLErrorCannotConnectToHost), @(NSURLErrorNetworkConnectionLost), @(NSURLErrorDNSLookupFailed), @(NSURLErrorInternationalRoamingOff), @(NSURLErrorDataNotAllowed), @(NSURLErrorSecureConnectionFailed) ];
  NSURL *failed = error.userInfo[NSURLErrorFailingURLErrorKey];
  if ([offlineCodes containsObject:@(error.code)] && CTHostIn(failed.host ?: @"soundcloud.com", @[ @"soundcloud.com" ])) [self loadOffline:YES];
}

- (void)webView:(WKWebView *)webView didCommitNavigation:(WKNavigation *)navigation {
  if (webView == self.web) [self.main log:[NSString stringWithFormat:@"page started after %.1f s: %@", -[_loadStart timeIntervalSinceNow], webView.URL.absoluteString ?: @""]];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
  [webView.scrollView.refreshControl endRefreshing];
  if (webView == self.web) {
    [self.main log:[NSString stringWithFormat:@"page loaded after %.1f s", -[_loadStart timeIntervalSinceNow]]];
    // Pages Cloudtune doesn't run on (a captcha, sign-in) still show after a moment.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(4 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{ [self hideLoading]; });
  }
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
  // The page's process was stopped by iOS (usually memory). Always reload; after two crashes within
  // two minutes, load without the custom background (the biggest memory user) for this session.
  if (webView != self.web) return;
  if (!_crashes) _crashes = [NSMutableArray new];
  [_crashes addObject:NSDate.date];
  [_crashes filterUsingPredicate:[NSPredicate predicateWithBlock:^BOOL(NSDate *d, NSDictionary *b) { return -[d timeIntervalSinceNow] < 120; }]];
  if (_crashes.count >= 2 && !self.safeMode) self.safeMode = YES;
  [self.main log:[NSString stringWithFormat:@"page process ended at %@ (%lu in 2 min)%@", webView.URL.absoluteString ?: @"", (unsigned long)_crashes.count, self.safeMode ? @", safe mode on" : @""]];
  NSString *url = webView.URL.absoluteString;
  [self loadURL:url.length ? url : kHome];
}

#pragma mark - Popups and dialogs

- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)cfg forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
  NSURL *u = action.request.URL;
  NSString *scheme = u.scheme.lowercaseString ?: @"";
  BOOL inApp = !u.absoluteString.length || [scheme isEqualToString:@"about"] || CTHostIn(u.host ?: @"", PopupHosts());
  if (!inApp) {
    if ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"]) [UIApplication.sharedApplication openURL:u options:@{} completionHandler:nil];
    return nil;
  }
  WKWebView *popup = [[WKWebView alloc] initWithFrame:CGRectZero configuration:cfg];
  // On a phone, Google, Apple and Facebook show their phone sign-in pages.
  popup.customUserAgent = UIDevice.currentDevice.userInterfaceIdiom == UIUserInterfaceIdiomPhone ? kPhoneUserAgent : kUserAgent;
  popup.navigationDelegate = self;
  popup.UIDelegate = self;
  CTPopupController *pc = [CTPopupController new];
  pc.web = popup;
  UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:pc];
  nav.modalPresentationStyle = UIModalPresentationPageSheet;
  [[self topController] presentViewController:nav animated:YES completion:nil];
  return popup;
}

- (void)webViewDidClose:(WKWebView *)webView {
  if (webView == self.web) return;
  UIViewController *vc = [self topController];
  while (vc && vc != self) {
    if ([vc isKindOfClass:UINavigationController.class] && [((UINavigationController *)vc).viewControllers.firstObject isKindOfClass:CTPopupController.class] && ((CTPopupController *)((UINavigationController *)vc).viewControllers.firstObject).web == webView) {
      [vc dismissViewControllerAnimated:YES completion:nil];
      return;
    }
    vc = vc.presentingViewController;
  }
}

- (UIViewController *)topController {
  UIViewController *vc = self;
  while (vc.presentedViewController) vc = vc.presentedViewController;
  return vc;
}

- (void)webView:(WKWebView *)webView runJavaScriptAlertPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(void))done {
  UIAlertController *a = [UIAlertController alertControllerWithTitle:nil message:message preferredStyle:UIAlertControllerStyleAlert];
  [a addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { done(); }]];
  [[self topController] presentViewController:a animated:YES completion:nil];
}

- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))done {
  UIAlertController *a = [UIAlertController alertControllerWithTitle:nil message:message preferredStyle:UIAlertControllerStyleAlert];
  [a addAction:[UIAlertAction actionWithTitle:@"Cancel" style:UIAlertActionStyleCancel handler:^(UIAlertAction *x) { done(NO); }]];
  [a addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { done(YES); }]];
  [[self topController] presentViewController:a animated:YES completion:nil];
}

- (void)webView:(WKWebView *)webView runJavaScriptTextInputPanelWithPrompt:(NSString *)prompt defaultText:(NSString *)text initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSString *))done {
  UIAlertController *a = [UIAlertController alertControllerWithTitle:nil message:prompt preferredStyle:UIAlertControllerStyleAlert];
  [a addTextFieldWithConfigurationHandler:^(UITextField *f) { f.text = text; }];
  [a addAction:[UIAlertAction actionWithTitle:@"Cancel" style:UIAlertActionStyleCancel handler:^(UIAlertAction *x) { done(nil); }]];
  [a addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { done(a.textFields.firstObject.text); }]];
  [[self topController] presentViewController:a animated:YES completion:nil];
}

#pragma mark - Hardware keyboard (iPad), like the desktop shortcuts

- (NSArray<UIKeyCommand *> *)keyCommands {
  UIKeyCommand *settings = [UIKeyCommand keyCommandWithInput:@"," modifierFlags:UIKeyModifierCommand action:@selector(openSettings)];
  settings.discoverabilityTitle = @"Cloudtune Settings";
  UIKeyCommand *reload = [UIKeyCommand keyCommandWithInput:@"r" modifierFlags:UIKeyModifierCommand action:@selector(reloadPage)];
  reload.discoverabilityTitle = @"Reload";
  return @[ settings, reload ];
}
- (void)openSettings { [self emit:@"ct:cmd" data:@"settings"]; }
- (void)reloadPage { [self.web reload]; }

@end
