#import "CTApp.h"

// A tab's page: it just hosts the shared web view while its tab is selected.
@interface CTTabHost : UIViewController
@property (nonatomic, copy) NSString *tabId;
@end

@implementation CTTabHost
- (void)viewDidLoad {
  [super viewDidLoad];
  self.view.backgroundColor = UIColor.blackColor;
}
- (UIViewController *)childViewControllerForStatusBarStyle {
  return self.childViewControllers.firstObject;
}
- (void)viewDidLayoutSubviews {
  [super viewDidLayoutSubviews];
  for (UIViewController *c in self.childViewControllers) if (!CGRectEqualToRect(c.view.frame, self.view.bounds)) c.view.frame = self.view.bounds;
}
@end

@implementation CTTabController {
  BOOL _hidden;
}

- (instancetype)init {
  if (!(self = [super init])) return nil;
  _webController = [CTWebController new];
  _webController.tabs = self;
  NSArray *tabs = @[
    @[ @"home", @"Home", @"house", @"house.fill" ],
    @[ @"search", @"Search", @"magnifyingglass", @"magnifyingglass" ],
    @[ @"library", @"Library", @"books.vertical", @"books.vertical.fill" ],
    @[ @"downloads", @"Downloads", @"arrow.down.circle", @"arrow.down.circle.fill" ],
    @[ @"settings", @"Settings", @"gearshape", @"gearshape.fill" ],
  ];
  NSMutableArray *hosts = [NSMutableArray new];
  for (NSArray *t in tabs) {
    CTTabHost *h = [CTTabHost new];
    h.tabId = t[0];
    h.tabBarItem = [[UITabBarItem alloc] initWithTitle:t[1] image:[UIImage systemImageNamed:t[2]] selectedImage:[UIImage systemImageNamed:t[3]]];
    [hosts addObject:h];
  }
  self.viewControllers = hosts;
  self.delegate = self;
  self.tabBar.tintColor = UIColor.whiteColor;
  self.overrideUserInterfaceStyle = UIUserInterfaceStyleDark;
  // The page starts loading right away, and goes into the Home tab once the tabs exist.
  [_webController loadViewIfNeeded];
  [self hostSelected];
  return self;
}

// iOS can load this controller's view while its tabs are still being assigned (no tabs yet), so the
// page is put into the selected tab at every step until it's there. Before, it was only tried in
// viewDidLoad, which could run with no tabs: the page then never started (black screen, no log)
// until a tab switch.
- (void)hostSelected {
  if (!self.webController || !self.viewControllers.count) return;
  CTTabHost *h = (CTTabHost *)(self.selectedViewController ?: self.viewControllers.firstObject);
  if ([h isKindOfClass:CTTabHost.class] && self.webController.parentViewController != h) [self host:h];
}

- (void)viewDidLoad {
  [super viewDidLoad];
  [self hostSelected];
}

- (void)viewWillAppear:(BOOL)animated {
  [super viewWillAppear:animated];
  [self hostSelected];
}

- (void)viewDidAppear:(BOOL)animated {
  [super viewDidAppear:animated];
  [self hostSelected];
}

- (UIViewController *)childViewControllerForStatusBarStyle {
  return self.webController;
}

// Moves the web view (and its controller) into the given tab. WKWebView keeps its page.
- (void)host:(CTTabHost *)h {
  CTWebController *w = self.webController;
  if (!h || !w || w.parentViewController == h) return;
  [w willMoveToParentViewController:nil];
  [w.view removeFromSuperview];
  [w removeFromParentViewController];
  [h addChildViewController:w];
  w.view.frame = h.view.bounds;
  w.view.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  [h.view addSubview:w.view];
  [w didMoveToParentViewController:h];
}

- (BOOL)tabBarController:(UITabBarController *)tbc shouldSelectViewController:(UIViewController *)vc {
  // Move first, so the page is already there when the tab switch is drawn.
  if ([vc isKindOfClass:CTTabHost.class]) [self host:(CTTabHost *)vc];
  return YES;
}

- (void)tabBarController:(UITabBarController *)tbc didSelectViewController:(UIViewController *)vc {
  if ([vc isKindOfClass:CTTabHost.class]) [self.webController tabTapped:((CTTabHost *)vc).tabId];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(.4 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{ [self.webController pushInsets]; });
}

// The page says which tab its current screen belongs to (no action is run).
- (void)selectTab:(NSString *)tabId {
  for (NSUInteger i = 0; i < self.viewControllers.count; i++) {
    CTTabHost *h = (CTTabHost *)self.viewControllers[i];
    if (![h.tabId isEqualToString:tabId] || self.selectedIndex == i) continue;
    [self host:h];
    self.selectedIndex = i;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(.4 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{ [self.webController pushInsets]; });
    return;
  }
}

- (void)refreshHost {
  // What a tab switch does (which fixed the black screen): into another tab and back, sized to it.
  CTTabHost *h = (CTTabHost *)self.selectedViewController;
  if (![h isKindOfClass:CTTabHost.class]) return;
  for (CTTabHost *o in self.viewControllers) if (o != h) {
    [self host:o];
    break;
  }
  [self host:h];
  [h.view setNeedsLayout];
  [h.view layoutIfNeeded];
  [self.webController.view setNeedsLayout];
  [self.webController.view layoutIfNeeded];
}

// Hidden while Now Playing fills the screen, like the Music app.
- (void)setBarHidden:(BOOL)hidden {
  if (_hidden == hidden) return;
  _hidden = hidden;
  if (!hidden) self.tabBar.hidden = NO;
  [UIView animateWithDuration:.25 animations:^{
    self.tabBar.alpha = hidden ? 0 : 1;
  } completion:^(BOOL done) {
    if (self->_hidden) self.tabBar.hidden = YES;
    [self.webController pushInsets];
  }];
}

@end
