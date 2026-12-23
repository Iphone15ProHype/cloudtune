// Cloudtune for iOS. The desktop app is an Electron shell around soundcloud.com; this is the same
// shell for iPhone/iPad: a WKWebView running Cloudtune's preload and theme, plus a port of the
// Electron main process (web/main.js) in a long-lived JavaScriptCore context.
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <JavaScriptCore/JavaScriptCore.h>

@class CTWebController;

typedef void (^CTReply)(id _Nullable result, NSString *_Nullable error);

NS_ASSUME_NONNULL_BEGIN

// The main-process port: runs web/main.js and gives it networking, files and cookies.
@interface CTMain : NSObject
@property (nonatomic, readonly) NSURL *dataDir;   // private: Application Support/Cloudtune
@property (nonatomic, readonly) NSURL *docsDir;   // Documents, shown in the Files app
@property (nonatomic, copy) NSString *frameVars;
@property (nonatomic) BOOL frameStill;
- (instancetype)initWithController:(CTWebController *)controller;
- (void)invoke:(NSString *)channel args:(NSArray *)args reply:(CTReply)reply;
- (void)send:(NSString *)channel args:(NSArray *)args;
- (void)setClientId:(NSString *)clientId;
- (nullable NSDictionary *)offlineEntry:(NSString *)songId;
- (nullable NSURL *)fileURL:(NSString *)path;     // "docs:..." or a path in dataDir
- (NSString *)settingsJSON;
// Appends a line to Files > Cloudtune > Support > Cloudtune log.txt.
- (void)log:(NSString *)line;
@end

// ctoffline:// (downloads and the offline page) and ctmedia:// (background video).
@interface CTSchemeHandler : NSObject <WKURLSchemeHandler>
- (instancetype)initWithMain:(CTMain *)main;
@end

@class CTTabController;

@interface CTWebController : UIViewController <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply>
@property (nonatomic, strong, readonly) WKWebView *web;
@property (nonatomic, weak, nullable) CTTabController *tabs;
// Tells the page how much of it the tab bar covers (again).
- (void)pushInsets;
// After repeated crashes the page loads without the custom background (memory).
@property (nonatomic) BOOL safeMode;
- (void)tabTapped:(NSString *)tabId;
- (void)emit:(NSString *)channel data:(nullable id)data;
- (void)navigate:(NSString *)kind;
- (void)setBarColor:(NSString *)cssColor;
@end

// iPhone: the system tab bar (Liquid Glass on iOS 26). There is one web view; it moves into
// whichever tab is selected, and the tabs drive Cloudtune's own Home/Search/Library/... actions.
@interface CTTabController : UITabBarController <UITabBarControllerDelegate>
@property (nonatomic, strong, readonly) CTWebController *webController;
- (void)selectTab:(NSString *)tabId;
- (void)setBarHidden:(BOOL)hidden;
// Re-attaches the page to its tab (WebKit sometimes doesn't draw a page that loaded before the
// window was on screen, until it's moved).
- (void)refreshHost;
@end

@interface CTAppDelegate : UIResponder <UIApplicationDelegate>
@end

@interface CTSceneDelegate : UIResponder <UIWindowSceneDelegate>
@property (nonatomic, strong, nullable) UIWindow *window;
@end

// Image helpers (CTImage.m), ports of main.js artworkColor() and blurredArt().
NSDictionary *_Nullable CTArtworkColor(NSData *data);
NSString *_Nullable CTBlurredArt(NSData *data, int radius);

NS_ASSUME_NONNULL_END
